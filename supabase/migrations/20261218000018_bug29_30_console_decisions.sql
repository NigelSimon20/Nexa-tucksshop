-- BUG-29: Confirm and Reject in the Infinity Nexa console acted on one click and kept no record
-- beyond who and when. BUG-30: rejecting needed no reason and the shop was never told.
--
-- Now:
-- * The console asks for confirmation repeating the shop, amount and reference (app side).
-- * Every decision stores who (id and name) and when, and writes an audit_log row.
-- * Rejecting needs a reason from a fixed list, plus a note (required for "other"). The shop gets a
--   notification and sees the reason on its Subscription page.
-- * A confirmed payment can be reversed with a reason: the months it added are taken off again, the
--   shop is told, and it is audited.

alter table subscription_payments drop constraint subscription_payments_status_check;
alter table subscription_payments
  add constraint subscription_payments_status_check check (status in ('pending', 'confirmed', 'rejected', 'reversed')),
  add column decided_by_name text,
  add column decision_reason text check (decision_reason in ('reference_not_found', 'amount_wrong', 'duplicate', 'other')),
  add column decision_note text,
  add column paid_until date,            -- the shop's end date after this payment was confirmed
  add column reversed_by uuid references auth.users (id),
  add column reversed_by_name text,
  add column reversed_at timestamptz,
  add column reverse_reason text;

create function _reject_reason_label(p text) returns text
language sql immutable as $$
  select case p
    when 'reference_not_found' then 'We could not find this reference on our statement'
    when 'amount_wrong' then 'The amount received is different from the amount entered'
    when 'duplicate' then 'This payment was already used'
    else 'Other' end
$$;

drop function review_subscription_payment(uuid, boolean);

-- p: { id, ok, reason (when rejecting), note }
create function decide_subscription_payment(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  sp subscription_payments;
  sh shops;
  v_ok boolean := (p ->> 'ok')::boolean;
  v_reason text := nullif(p ->> 'reason', '');
  v_note text := nullif(trim(coalesce(p ->> 'note', '')), '');
  v_name text;
  v_until date;
begin
  if not is_platform_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select full_name into v_name from platform_admins where user_id = auth.uid();
  select * into sp from subscription_payments where id = (p ->> 'id')::uuid for update;
  if not found then raise exception 'Payment not found'; end if;
  if sp.status <> 'pending' then raise exception 'This payment has already been decided'; end if;
  if v_ok is null then raise exception 'Confirm or reject'; end if;

  if v_ok then
    select * into sh from shops where id = sp.shop_id for update;
    v_until := (greatest(sh.trial_ends_at, _today()) + make_interval(months => sp.months))::date;
    update shops set trial_ends_at = v_until, subscription_status = 'active' where id = sh.id;
    update subscription_payments set status = 'confirmed', decided_by = auth.uid(), decided_by_name = v_name, decided_at = now(),
           decision_note = v_note, paid_until = v_until
     where id = sp.id;
    insert into notifications (shop_id, kind, title, body, href)
    values (sp.shop_id, 'subscription', 'Subscription payment confirmed',
            'Reference ' || sp.reference || '. Paid until ' || to_char(v_until, 'DD Mon YYYY') || '.', '/subscription');
  else
    if v_reason is null then raise exception 'Choose why the payment is rejected'; end if;
    if v_reason = 'other' and v_note is null then raise exception 'Say why the payment is rejected'; end if;
    update subscription_payments set status = 'rejected', decided_by = auth.uid(), decided_by_name = v_name, decided_at = now(),
           decision_reason = v_reason, decision_note = v_note
     where id = sp.id;
    insert into notifications (shop_id, kind, title, body, href)
    values (sp.shop_id, 'subscription', 'Subscription payment rejected',
            'Reference ' || sp.reference || ': ' || _reject_reason_label(v_reason) || coalesce('. ' || v_note, '') || '.', '/subscription');
  end if;

  insert into audit_log (shop_id, action, entity, entity_id, before, after)
  select sp.shop_id, case when v_ok then 'subscription.confirm' else 'subscription.reject' end, 'subscription_payments', sp.id,
         to_jsonb(sp), to_jsonb(x) from subscription_payments x where x.id = sp.id;
  perform _touch(sp.shop_id, 'subscription', 'shop', 'notifications');
end;
$$;

-- Undo a confirmation made in error: takes the payment's months off the shop's end date again.
create function reverse_subscription_payment(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare
  sp subscription_payments;
  sh shops;
  v_name text;
  v_until date;
begin
  if not is_platform_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Say why the payment is reversed'; end if;
  select full_name into v_name from platform_admins where user_id = auth.uid();
  select * into sp from subscription_payments where id = p_id for update;
  if not found or sp.status <> 'confirmed' then raise exception 'Only a confirmed payment can be reversed'; end if;
  select * into sh from shops where id = sp.shop_id for update;
  v_until := (sh.trial_ends_at - make_interval(months => sp.months))::date;
  update shops set trial_ends_at = v_until,
         subscription_status = case
           when v_until < _today() then 'expired'
           when not exists (select 1 from subscription_payments x where x.shop_id = sh.id and x.status = 'confirmed' and x.id <> sp.id) then 'trial'
           else subscription_status end
   where id = sh.id;
  update subscription_payments set status = 'reversed', reversed_by = auth.uid(), reversed_by_name = v_name, reversed_at = now(),
         reverse_reason = trim(p_reason)
   where id = sp.id;
  insert into notifications (shop_id, kind, title, body, href)
  values (sp.shop_id, 'subscription', 'Subscription payment reversed',
          'Reference ' || sp.reference || ': ' || trim(p_reason) || '. Paid until ' || to_char(v_until, 'DD Mon YYYY') || '.', '/subscription');
  insert into audit_log (shop_id, action, entity, entity_id, before, after)
  select sp.shop_id, 'subscription.reverse', 'subscription_payments', sp.id, to_jsonb(sp), to_jsonb(x)
    from subscription_payments x where x.id = sp.id;
  perform _touch(sp.shop_id, 'subscription', 'shop', 'notifications');
end;
$$;

-- The console reads the audit trail of subscription decisions.
create policy platform_subscription_audit on audit_log for select to authenticated
  using (is_platform_admin() and entity = 'subscription_payments');

grant execute on function decide_subscription_payment(jsonb), reverse_subscription_payment(uuid, text) to authenticated;
