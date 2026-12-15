// 오늘의 점심 멘트: KST 날짜 헬퍼 / 백엔드 생성 API 호출 / Supabase 저장·조회
import { supabase } from '../supabase'

// ---------- KST(한국시간) 기준 날짜 헬퍼 ----------

export function getKSTDateString(date = new Date()) {
  // en-CA 로케일은 YYYY-MM-DD 형식을 반환합니다.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

export function getKSTWeekday(date = new Date()) {
  const weekday = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    weekday: 'short',
  }).format(date)
  return `${weekday}요일`
}

function addDaysToDateString(dateStr, days) {
  const date = new Date(`${dateStr}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

export function getVoteUrl() {
  return `${window.location.origin}${window.location.pathname}`
}

// 프롬프트에 넘길 일반 음식 갈래만 추출합니다.
// 상호명·지점명·대표 메뉴는 절대 포함하지 않습니다.
// menu 필드의 태그는 특정 요리명이 섞일 수 있어 사용하지 않고,
// 카카오 category_name("음식점 > 일식 > 초밥, 롤")의 두 번째 조각(일식)처럼
// 장르 수준의 단어만 사용합니다.
export function buildFoodCategories(favorites = []) {
  const categories = new Set()

  for (const fav of favorites) {
    const parts = String(fav?.category_name || '')
      .split('>')
      .map(part => part.trim())
      .filter(Boolean)
    const category = parts.length > 1 ? parts[1] : parts[0]
    if (category && category !== '음식점') categories.add(category)

    if (categories.size >= 8) break
  }

  return [...categories].slice(0, 8)
}

// ---------- DB 행 <-> 화면 멘트 변환 ----------

function rowToMessage(row) {
  if (!row) return null
  return {
    date: row.date,
    cardTitle: row.card_title || '',
    cardSummary: row.card_summary || '',
    fullMessage: row.full_message || '',
    storyTopic: row.story_topic || '',
    voteUrl: row.vote_url || '',
  }
}

// 오늘 확정 저장된 멘트 조회 (테이블 마이그레이션 전이면 null 반환 후 무시)
export async function fetchTodayLunchMessage() {
  const { data, error } = await supabase
    .from('lunch_messages')
    .select('*')
    .eq('date', getKSTDateString())
    .maybeSingle()

  if (error) {
    console.warn('오늘의 점심 멘트 조회 실패 (마이그레이션 적용 여부 확인):', error.message)
    return null
  }

  return rowToMessage(data)
}

// 최근 5일간 확정된 음식 이야기 소재 (중복 방지용)
export async function fetchRecentStoryTopics() {
  const today = getKSTDateString()
  const fiveDaysAgo = addDaysToDateString(today, -5)

  const { data, error } = await supabase
    .from('lunch_messages')
    .select('story_topic')
    .gte('date', fiveDaysAgo)
    .lt('date', today)
    .not('story_topic', 'is', null)
    .order('date', { ascending: false })
    .limit(5)

  if (error) {
    console.warn('최근 5일 소재 조회 실패:', error.message)
    return []
  }

  return (data || []).map(row => (row.story_topic || '').trim()).filter(Boolean)
}

// 오늘 확정 멘트를 lunch_messages에 upsert (하루 1행)
// 두 번째 인자는 상호명이 아닌 일반 음식 갈래 목록입니다. (DB 컬럼 candidates에 저장)
export async function saveTodayLunchMessage(message, foodCategories = []) {
  const today = getKSTDateString()

  const { data, error } = await supabase
    .from('lunch_messages')
    .upsert(
      {
        date: today,
        card_title: message.cardTitle,
        card_summary: message.cardSummary,
        full_message: message.fullMessage,
        story_topic: message.storyTopic || null,
        candidates: foodCategories,
        vote_url: getVoteUrl(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'date' },
    )
    .select('*')
    .single()

  if (error) throw error
  return rowToMessage(data)
}

// ---------- 백엔드 Gemini 생성 API 호출 ----------
// 기본값은 동일 도메인의 POST /api/lunch-message 입니다.
//  - 운영(Vercel): Serverless Function(api/lunch-message.mjs)
//  - 개발(Vite dev/preview): 미들웨어(server/lunch-message.mjs)가 같은 경로 제공
// VITE_LUNCH_MESSAGE_API_URL을 지정한 경우에만 그 주소를 우선 호출합니다.
// (예: 독립 Node 서버를 별도로 띄울 때)

function normalizeGeneratedMessage(data) {
  if (!data) throw new Error('멘트 생성 API 응답이 없습니다.')
  return {
    cardTitle: String(data.cardTitle || ''),
    cardSummary: String(data.cardSummary || ''),
    fullMessage: String(data.fullMessage || ''),
    storyTopic: String(data.storyTopic || ''),
    source: data.source || 'gemini',
    fallbackReason: String(data.fallbackReason || ''),
    neutralityFiltered: Boolean(data.neutralityFiltered),
  }
}

// foodCategories: 프롬프트 참고용 일반 음식 갈래만 전달합니다.
// forbiddenNames: 상호명 목록. Gemini 프롬프트에는 절대 넣지 않고 서버의
//                 후처리 필터(상호명 치환 전용)로만 사용합니다.
export async function generateLunchMessage({
  foodCategories = [],
  forbiddenNames = [],
  recentTopics = [],
} = {}) {
  const payload = {
    foodCategories,
    forbiddenNames,
    recentTopics,
    date: getKSTDateString(),
    weekday: getKSTWeekday(),
    voteUrl: getVoteUrl(),
  }

  const endpoint =
    import.meta.env.VITE_LUNCH_MESSAGE_API_URL?.trim() || '/api/lunch-message'

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!response.ok) throw new Error(`멘트 생성 API 오류 (${response.status})`)
  return normalizeGeneratedMessage(await response.json())
}

// ---------- 최후의 클라이언트 Fallback (API 전부 실패해도 공유는 계속) ----------
// 상호명·특정 후보를 언급하지 않는 완결형 중립 멘트 중에서 무작위로 반환합니다.

const LOCAL_FALLBACK_MESSAGES = [
  {
    cardTitle: '오늘도 힘내요! 점심 투표해요 🍚',
    cardSummary: '시원한 국물 한 모금의 청량함, 투표로 만나요!',
    fullMessage:
      '🍚 새로운 한 끼가 오늘의 컨디션을 바꿔주곤 하죠. 맑고 시원한 국물을 한 모금 넘기면 입안이 먼저 환해지고, 쫄깃한 면발을 천천히 씹을수록 고소한 감칠맛이 은은하게 올라와요. 냉면의 동치미국물은 채소와 과일을 숙성해 만든다는 이야기가 전해지며, 그 청량함이 입맛을 깨우는 비결로 꼽혀요. 오늘도 맛있는 선택으로 기분 좋은 오후를 시작해 봐요! 😋',
    storyTopic: '동치미국물의 유래와 청량한 맛의 비밀',
  },
  {
    cardTitle: '알록달록한 점심으로 기분 전환해요',
    cardSummary: '아삭한 식감과 매콤달콤함의 조화, 투표해요!',
    fullMessage:
      '🌈 그릇에 담긴 알록달록한 채소와 고소한 참기름 향이 먼저 눈길을 사로잡죠. 쓱쓱 비벼 한 입 넣으면 아삭한 식감과 매콤달콤한 양념이 입안을 산뜻하게 깨워줘요. 비빔밥은 남은 음식을 한 그릇에 담아 먹는 지혜에서 발전했다는 이야기가 전해져요. 오늘도 생기 넘치는 한 끼로 기분 전환해 봐요! 🥗',
    storyTopic: '비빔밥이 한 그릇 음식으로 발전한 이야기',
  },
  {
    cardTitle: '따끈한 한 그릇으로 힘내봐요!',
    cardSummary: '깊은 감칠맛의 국물이 주는 위로, 투표해요!',
    fullMessage:
      '♨️ 김이 모락모락 피어오르는 국 한 그릇이면 마음까지 따뜻해져요. 뽀얀 국물을 한술 뜨면 깊은 감칠맛이 온몸에 번지고, 부드러운 건더기가 든든함까지 더해줘요. 국밥은 시장 어귀에서 허기를 달래던 서민 음식으로 자리 잡았다는 이야기가 전해져요. 오늘도 따끈한 한 끼와 함께 오후를 힘차게 시작해 봐요! 💪',
    storyTopic: '국밥이 서민 음식으로 자리 잡은 이야기',
  },
]

export function buildLocalFallbackMessage() {
  const picked =
    LOCAL_FALLBACK_MESSAGES[Math.floor(Math.random() * LOCAL_FALLBACK_MESSAGES.length)]
  return { ...picked, source: 'fallback', fallbackReason: '멘트 생성 API에 연결하지 못했어요.' }
}
