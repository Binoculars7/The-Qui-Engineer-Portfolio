-- Run this in the Supabase SQL Editor.

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  tag text not null,
  description text not null,
  date text not null,
  tool text not null,
  type text not null,
  status text not null,
  category text not null check (category in ('mechanical', 'simulation')),
  image text not null,
  image_alt text not null default '',
  link text not null default '',
  published boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.projects enable row level security;

create policy "Published projects are public"
on public.projects
for select
using (published = true);

insert into storage.buckets (id, name, public)
values ('project-images', 'project-images', true)
on conflict (id) do update set public = true;
