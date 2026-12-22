-- Deleting a shop cascades to its memberships, and the staff audit trigger then wrote an
-- audit_log row for a shop that no longer exists, so the delete failed on the foreign key.
-- Nothing is audited for a shop that is being deleted: its audit log goes with it.

create or replace function _audit() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_before jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_after jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_row jsonb := coalesce(v_after, v_before);
  v_action text := tg_argv[0];
  v_shop uuid := (v_row ->> case when tg_table_name = 'shops' then 'id' else 'shop_id' end)::uuid;
begin
  if not exists (select 1 from shops where id = v_shop) then return null; end if;
  if v_action = 'stock_take.decide' then v_action := 'stock_take.' || case when new.status = 'approved' then 'approve' else 'reject' end; end if;
  if v_action = 'staff' then v_action := 'staff.' || case tg_op when 'INSERT' then 'add' when 'DELETE' then 'remove' else 'update' end; end if;
  insert into audit_log (shop_id, user_id, action, entity, entity_id, before, after)
  values (
    v_shop,
    coalesce(auth.uid(),
             case when tg_op = 'UPDATE' then (v_after ->> 'updated_by')::uuid end,
             case when tg_op = 'INSERT' then (v_after ->> 'created_by')::uuid end),
    v_action, tg_table_name, (v_row ->> 'id')::uuid, v_before, v_after);
  perform _touch(v_shop, 'audit');
  return null;
end;
$$;
