-- Phase 4: dark mode. Each user's choice (light, dark, or match the phone) is kept with their
-- account, so it follows them to another device. Shop staff and Infinity Nexa admins alike.

create table user_prefs (
  user_id uuid primary key references auth.users (id) on delete cascade,
  theme text not null default 'system' check (theme in ('light', 'dark', 'system')),
  updated_at timestamptz not null default now()
);
alter table user_prefs enable row level security;
create policy own_prefs on user_prefs for select to authenticated using (user_id = auth.uid());
grant select on user_prefs to authenticated;

create function set_theme(p_theme text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_theme not in ('light', 'dark', 'system') then raise exception 'Choose light, dark or match my phone'; end if;
  insert into user_prefs (user_id, theme) values (auth.uid(), p_theme)
  on conflict (user_id) do update set theme = excluded.theme, updated_at = now();
end;
$$;
grant execute on function set_theme(text) to authenticated;
