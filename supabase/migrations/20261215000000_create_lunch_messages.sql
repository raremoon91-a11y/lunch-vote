-- 오늘의 점심 멘트 저장 테이블
-- - 하루에 한 행(date PK). 공유 시 확정된 fullMessage를 저장해 두었다가
--   투표 페이지 상단 배너로 노출하고, 최근 5일치 story_topic으로 중복 방지에도 씁니다.
create table if not exists public.lunch_messages (
  date text primary key, -- KST 기준 YYYY-MM-DD
  card_title text not null,
  card_summary text not null,
  full_message text not null,
  story_topic text, -- Gemini가 다룬 음식 비화/상식 소재 요약 (중복 방지용)
  candidates jsonb not null default '[]'::jsonb,
  vote_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.lunch_messages enable row level security;

-- RLS 정책과는 별도로 테이블 접근 권한(GRANT)이 필요합니다.
-- (Supabase 신규 프로젝트에서는 anon/authenticated에 기본 권한이 부여되지 않을 수 있음)
-- 프론트엔드는 anon 키로 조회/저장(upsert)을 수행하므로 세 권한을 모두 부여합니다.
grant select, insert, update
  on public.lunch_messages
  to anon, authenticated;

-- 기존 votes/favorites와 동일하게 anon 접근 허용 (사내 소규모 앱 전제)
drop policy if exists "lunch_messages_select_all" on public.lunch_messages;
create policy "lunch_messages_select_all"
  on public.lunch_messages for select
  to anon, authenticated
  using (true);

drop policy if exists "lunch_messages_insert_all" on public.lunch_messages;
create policy "lunch_messages_insert_all"
  on public.lunch_messages for insert
  to anon, authenticated
  with check (true);

drop policy if exists "lunch_messages_update_all" on public.lunch_messages;
create policy "lunch_messages_update_all"
  on public.lunch_messages for update
  to anon, authenticated
  using (true)
  with check (true);
