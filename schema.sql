-- PAYTRACK AI schema: run in Supabase SQL Editor.
-- All tenant-owned business data is scoped by business_id and protected with RLS.

create extension if not exists pgcrypto;

create type public.member_role as enum ('owner','admin','accountant','salesperson','viewer');
create type public.member_status as enum ('invited','active','suspended');
create type public.invoice_status as enum ('draft','unpaid','partial','paid','overdue','void');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.businesses (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  name text not null check (char_length(name) between 1 and 140),
  legal_name text,
  email text,
  phone text,
  website text,
  address jsonb not null default '{}'::jsonb,
  default_currency char(3) not null default 'USD',
  timezone text not null default 'UTC',
  logo_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.business_members (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.member_role not null default 'viewer',
  status public.member_status not null default 'active',
  created_at timestamptz not null default now(),
  unique (business_id,user_id)
);

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 160),
  email text,
  phone text,
  notes text,
  address jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete restrict,
  invoice_number text not null,
  issue_date date not null default current_date,
  due_date date not null,
  description text not null,
  currency char(3) not null default 'USD',
  subtotal numeric(14,2) not null check (subtotal >= 0),
  tax_amount numeric(14,2) not null default 0 check (tax_amount >= 0),
  discount_amount numeric(14,2) not null default 0 check (discount_amount >= 0),
  total_amount numeric(14,2) not null check (total_amount >= 0),
  amount_paid numeric(14,2) not null default 0 check (amount_paid >= 0),
  status public.invoice_status not null default 'unpaid',
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id,invoice_number),
  check (amount_paid <= total_amount),
  check (due_date >= issue_date)
);

create table public.invoice_items (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  description text not null,
  quantity numeric(12,3) not null check (quantity > 0),
  unit_price numeric(14,2) not null check (unit_price >= 0),
  line_total numeric(14,2) generated always as (round(quantity * unit_price,2)) stored,
  created_at timestamptz not null default now()
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete restrict,
  amount numeric(14,2) not null check (amount > 0),
  currency char(3) not null,
  method text not null default 'other',
  provider text,
  provider_reference text,
  paid_at date not null default current_date,
  status text not null default 'recorded' check (status in ('pending','recorded','failed','refunded')),
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  description text not null,
  category text,
  amount numeric(14,2) not null check (amount > 0),
  currency char(3) not null,
  expense_date date not null default current_date,
  vendor text,
  receipt_path text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.quotations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete restrict,
  quote_number text not null,
  issue_date date not null default current_date,
  expiry_date date,
  currency char(3) not null default 'USD',
  total_amount numeric(14,2) not null check (total_amount >= 0),
  status text not null default 'draft',
  converted_invoice_id uuid references public.invoices(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (business_id,quote_number)
);

create table public.reminders (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  channel text not null default 'email',
  scheduled_for timestamptz not null,
  sent_at timestamptz,
  status text not null default 'scheduled' check (status in ('scheduled','sent','failed','cancelled')),
  message text,
  created_at timestamptz not null default now()
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  body text not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  monthly_price numeric(10,2) not null default 0,
  annual_price numeric(10,2) not null default 0,
  currency char(3) not null default 'USD',
  limits jsonb not null default '{}'::jsonb,
  features jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  plan_id uuid references public.plans(id) on delete set null,
  provider text,
  provider_customer_id text,
  provider_subscription_id text,
  status text not null default 'trialing',
  billing_interval text not null default 'monthly',
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  created_at timestamptz not null default now()
);

-- AI usage is maintained server-side. Free usage is one-time; paid usage is per billing period.
create table public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  period_start date not null,
  points_used integer not null default 0 check (points_used >= 0),
  updated_at timestamptz not null default now(),
  unique (business_id, period_start)
);

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid references public.businesses(id) on delete set null,
  subscription_id uuid references public.subscriptions(id) on delete set null,
  provider text not null,
  provider_reference text not null,
  amount numeric(14,2) not null,
  currency char(3) not null,
  status text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique(provider,provider_reference)
);

create table public.integrations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  provider text not null,
  status text not null default 'disconnected',
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique(business_id,provider)
);

create table public.business_settings (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  invoice_prefix text not null default 'INV',
  next_invoice_number bigint not null default 1,
  default_tax_rate numeric(7,4) not null default 0,
  reminder_settings jsonb not null default '{"enabled":false}'::jsonb,
  branding jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Membership helpers. SECURITY DEFINER avoids recursive RLS evaluation on business_members.
create or replace function public.is_business_member(target_business uuid)
returns boolean language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.business_members bm
    where bm.business_id = target_business
      and bm.user_id = auth.uid()
      and bm.status = 'active'
  );
$$;

create or replace function public.has_business_role(target_business uuid, allowed_roles public.member_role[])
returns boolean language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.business_members bm
    where bm.business_id = target_business
      and bm.user_id = auth.uid()
      and bm.status = 'active'
      and bm.role = any(allowed_roles)
  );
$$;

revoke all on function public.is_business_member(uuid) from public;
revoke all on function public.has_business_role(uuid, public.member_role[]) from public;
grant execute on function public.is_business_member(uuid) to authenticated;
grant execute on function public.has_business_role(uuid, public.member_role[]) to authenticated;

-- Automatically create profile for each new auth user.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer
set search_path = public
as $$
begin
  insert into public.profiles(id,full_name) values(new.id, coalesce(new.raw_user_meta_data->>'full_name',''));
  return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users
for each row execute procedure public.handle_new_user();

-- Keep invoice amount_paid synchronized with recorded payments.
create or replace function public.refresh_invoice_paid_amount()
returns trigger language plpgsql security definer
set search_path = public
as $$
declare target_invoice uuid;
begin
  target_invoice := coalesce(new.invoice_id,old.invoice_id);
  update public.invoices i
  set amount_paid = coalesce((select sum(p.amount) from public.payments p where p.invoice_id=target_invoice and p.status='recorded'),0),
      status = case
        when coalesce((select sum(p.amount) from public.payments p where p.invoice_id=target_invoice and p.status='recorded'),0) >= i.total_amount then 'paid'::public.invoice_status
        when coalesce((select sum(p.amount) from public.payments p where p.invoice_id=target_invoice and p.status='recorded'),0) > 0 then 'partial'::public.invoice_status
        else 'unpaid'::public.invoice_status end,
      updated_at=now()
  where i.id=target_invoice;
  return coalesce(new,old);
end;
$$;
create trigger payments_refresh_invoice after insert or update or delete on public.payments
for each row execute procedure public.refresh_invoice_paid_amount();

-- AI point accounting. The browser cannot edit ai_usage directly.
create or replace function public.change_ai_usage(p_business_id uuid, p_action text default 'status')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan_code text := 'free';
  v_cap integer := 5;
  v_period_start date := date '2000-01-01';
  v_period_end timestamptz := null;
  v_used integer := 0;
  v_allowed boolean := true;
begin
  if auth.uid() is null or not public.is_business_member(p_business_id) then
    raise exception 'Business access denied' using errcode = '42501';
  end if;
  if p_action not in ('status','consume','refund') then
    raise exception 'Invalid AI usage action';
  end if;

  select p.code,
         case p.code when 'starter' then 50 when 'pro' then 100 when 'business' then 1000 else 5 end,
         date_trunc('month', now())::date,
         s.current_period_end
    into v_plan_code, v_cap, v_period_start, v_period_end
  from public.subscriptions s
  join public.plans p on p.id = s.plan_id
  where s.business_id = p_business_id
    and s.status = 'active'
    and (s.current_period_end is null or s.current_period_end > now())
    and p.code in ('starter','pro','business')
  order by s.current_period_start desc nulls last, s.created_at desc
  limit 1;

  if v_plan_code = 'free' or v_plan_code is null then
    v_plan_code := 'free';
    v_cap := 5;
    v_period_start := date '2000-01-01';
    v_period_end := null;
  end if;

  insert into public.ai_usage(business_id, period_start, points_used)
  values (p_business_id, v_period_start, 0)
  on conflict (business_id, period_start) do nothing;

  select points_used into v_used
  from public.ai_usage
  where business_id = p_business_id and period_start = v_period_start
  for update;

  if p_action = 'consume' then
    if v_used >= v_cap then
      v_allowed := false;
    else
      update public.ai_usage
      set points_used = points_used + 1, updated_at = now()
      where business_id = p_business_id and period_start = v_period_start
      returning points_used into v_used;
    end if;
  elsif p_action = 'refund' and v_used > 0 then
    update public.ai_usage
    set points_used = points_used - 1, updated_at = now()
    where business_id = p_business_id and period_start = v_period_start
    returning points_used into v_used;
  end if;

  return jsonb_build_object(
    'plan', v_plan_code,
    'limit', v_cap,
    'used', v_used,
    'remaining', greatest(v_cap - v_used, 0),
    'period_start', v_period_start,
    'period_end', v_period_end,
    'allowed', v_allowed
  );
end;
$$;

-- RLS on all application tables.
alter table public.profiles enable row level security;
alter table public.businesses enable row level security;
alter table public.business_members enable row level security;
alter table public.customers enable row level security;
alter table public.invoices enable row level security;
alter table public.invoice_items enable row level security;
alter table public.payments enable row level security;
alter table public.expenses enable row level security;
alter table public.quotations enable row level security;
alter table public.reminders enable row level security;
alter table public.notifications enable row level security;
alter table public.plans enable row level security;
alter table public.subscriptions enable row level security;
alter table public.ai_usage enable row level security;
alter table public.transactions enable row level security;
alter table public.integrations enable row level security;
alter table public.business_settings enable row level security;
alter table public.audit_logs enable row level security;

create policy "profile read own" on public.profiles for select to authenticated using (id=auth.uid());
create policy "profile update own" on public.profiles for update to authenticated using (id=auth.uid()) with check (id=auth.uid());

create policy "business members read business" on public.businesses for select to authenticated using (owner_id=auth.uid() or public.is_business_member(id));
create policy "owner create business" on public.businesses for insert to authenticated with check (owner_id=auth.uid());
create policy "owner or admin update business" on public.businesses for update to authenticated using (public.has_business_role(id,array['owner','admin']::public.member_role[])) with check (public.has_business_role(id,array['owner','admin']::public.member_role[]));

create policy "members read membership" on public.business_members for select to authenticated using (public.is_business_member(business_id) or user_id=auth.uid());
create policy "owner admin manage members" on public.business_members for all to authenticated using (public.has_business_role(business_id,array['owner','admin']::public.member_role[])) with check (public.has_business_role(business_id,array['owner','admin']::public.member_role[]));
-- First workspace creator can add themselves as owner only if they own that business.
create policy "owner self join new business" on public.business_members for insert to authenticated
with check (user_id=auth.uid() and role='owner' and exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=auth.uid()));

create policy "customers member read" on public.customers for select to authenticated using (public.is_business_member(business_id));
create policy "customers authorized write" on public.customers for all to authenticated using (public.has_business_role(business_id,array['owner','admin','accountant','salesperson']::public.member_role[])) with check (public.has_business_role(business_id,array['owner','admin','accountant','salesperson']::public.member_role[]));

create policy "invoices member read" on public.invoices for select to authenticated using (public.is_business_member(business_id));
create policy "invoices authorized write" on public.invoices for all to authenticated using (public.has_business_role(business_id,array['owner','admin','accountant','salesperson']::public.member_role[])) with check (public.has_business_role(business_id,array['owner','admin','accountant','salesperson']::public.member_role[]));

create policy "items member read" on public.invoice_items for select to authenticated using (public.is_business_member(business_id));
create policy "items authorized write" on public.invoice_items for all to authenticated using (public.has_business_role(business_id,array['owner','admin','accountant','salesperson']::public.member_role[])) with check (public.has_business_role(business_id,array['owner','admin','accountant','salesperson']::public.member_role[]));

create policy "payments member read" on public.payments for select to authenticated using (public.is_business_member(business_id));
create policy "payments authorized write" on public.payments for all to authenticated using (public.has_business_role(business_id,array['owner','admin','accountant']::public.member_role[])) with check (public.has_business_role(business_id,array['owner','admin','accountant']::public.member_role[]));

create policy "expenses member read" on public.expenses for select to authenticated using (public.is_business_member(business_id));
create policy "expenses authorized write" on public.expenses for all to authenticated using (public.has_business_role(business_id,array['owner','admin','accountant']::public.member_role[])) with check (public.has_business_role(business_id,array['owner','admin','accountant']::public.member_role[]));

create policy "quotes member read" on public.quotations for select to authenticated using (public.is_business_member(business_id));
create policy "quotes authorized write" on public.quotations for all to authenticated using (public.has_business_role(business_id,array['owner','admin','accountant','salesperson']::public.member_role[])) with check (public.has_business_role(business_id,array['owner','admin','accountant','salesperson']::public.member_role[]));

create policy "reminders member read" on public.reminders for select to authenticated using (public.is_business_member(business_id));
create policy "reminders authorized write" on public.reminders for all to authenticated using (public.has_business_role(business_id,array['owner','admin','accountant']::public.member_role[])) with check (public.has_business_role(business_id,array['owner','admin','accountant']::public.member_role[]));

create policy "notifications own read" on public.notifications for select to authenticated using (user_id=auth.uid() and public.is_business_member(business_id));
create policy "notifications own update" on public.notifications for update to authenticated using (user_id=auth.uid() and public.is_business_member(business_id)) with check (user_id=auth.uid() and public.is_business_member(business_id));

create policy "plans publicly readable" on public.plans for select to authenticated using (active=true);
create policy "subscriptions member read" on public.subscriptions for select to authenticated using (public.is_business_member(business_id));
create policy "transactions member read" on public.transactions for select to authenticated using (business_id is not null and public.is_business_member(business_id));
create policy "integrations member read" on public.integrations for select to authenticated using (public.is_business_member(business_id));
create policy "integrations owner manage" on public.integrations for all to authenticated using (public.has_business_role(business_id,array['owner','admin']::public.member_role[])) with check (public.has_business_role(business_id,array['owner','admin']::public.member_role[]));
create policy "settings member read" on public.business_settings for select to authenticated using (public.is_business_member(business_id));
create policy "settings owner manage" on public.business_settings for all to authenticated using (public.has_business_role(business_id,array['owner','admin']::public.member_role[])) with check (public.has_business_role(business_id,array['owner','admin']::public.member_role[]));
create policy "audit logs owner admin read" on public.audit_logs for select to authenticated using (public.has_business_role(business_id,array['owner','admin']::public.member_role[]));

-- Grants required for Supabase client API.
grant usage on schema public to authenticated;
grant select,insert,update on public.profiles to authenticated;
grant select,insert,update on public.businesses to authenticated;
grant select,insert,update on public.business_members to authenticated;
grant select,insert,update,delete on public.customers to authenticated;
grant select,insert,update,delete on public.invoices to authenticated;
grant select,insert,update,delete on public.invoice_items to authenticated;
grant select,insert,update,delete on public.payments to authenticated;
grant select,insert,update,delete on public.expenses to authenticated;
grant select,insert,update,delete on public.quotations to authenticated;
grant select,insert,update,delete on public.reminders to authenticated;
grant select,update on public.notifications to authenticated;
grant select on public.plans,public.subscriptions,public.transactions to authenticated;
grant execute on function public.change_ai_usage(uuid,text) to authenticated;
grant select,insert,update,delete on public.integrations to authenticated;
grant select,insert,update on public.business_settings to authenticated;
grant select on public.audit_logs to authenticated;

insert into public.plans(code,name,monthly_price,annual_price,limits,features) values
('free','Free',0,0,'{"invoices_per_month":10,"team_members":1,"ai_points":5,"ai_points_reset":"one_time"}'::jsonb,'{"basic_invoices":true}'::jsonb),
('starter','Starter',9,90,'{"invoices_per_month":100,"team_members":2,"ai_points":50,"ai_points_reset":"billing_period"}'::jsonb,'{"pdf_export":true,"reminders":true}'::jsonb),
('pro','Pro',19,190,'{"invoices_per_month":1000,"team_members":5,"ai_points":100,"ai_points_reset":"billing_period"}'::jsonb,'{"ai_assistant":true,"advanced_reports":true,"smart_invoice_creation":true}'::jsonb),
('business','Business',39,390,'{"invoices_per_month":-1,"team_members":20,"ai_points":1000,"ai_points_reset":"billing_period"}'::jsonb,'{"multi_business":true,"team_controls":true}'::jsonb)
on conflict(code) do update set monthly_price=excluded.monthly_price, annual_price=excluded.annual_price, limits=excluded.limits, features=excluded.features, active=true;
