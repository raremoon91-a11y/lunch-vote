// 서버 전용 Gemini 멘트 생성 코어 + HTTP 핸들러.
//
// 이 모듈은 다음 실행 환경에서 재사용됩니다.
//  1) Vercel Serverless Function (api/lunch-message.mjs) — 운영 배포본
//  2) Vite 개발 서버 미들웨어 (vite.config.js) — `npm run dev` 로컬 테스트용
//  3) 독립 Node 서버 (server/index.mjs) — 로컬 대안 서버
//
// GEMINI_API_KEY는 절대 브라우저(프론트엔드 번들)에 노출되지 않습니다.
// 이 파일은 빌드 결과물에 포함되지 않고 Node 프로세스에서만 실행됩니다.
//
// 투표 공정성: 상호명·지점명은 Gemini 프롬프트에 절대 넣지 않습니다.
// 프론트는 일반 음식 갈래(foodCategories)만 보내고, 상호명은 후처리 필터
// (forbiddenNames) 전용으로만 전달합니다.

// 기본 모델은 gemini-3.5-flash-lite를 직접 사용합니다.
// (기존 모델은 단종되어 호출 시 404가 반환됨. GEMINI_MODEL 환경변수로 재정의 가능)
export const GEMINI_MODEL = 'gemini-3.5-flash-lite'
// 환경변수로 지정한 모델이 사용 불가능할 때 재시도하는 기본 모델
const FALLBACK_GEMINI_MODEL = 'gemini-3.5-flash-lite'

export const SYSTEM_INSTRUCTION = `[최우선 규칙 - 투표 공정성]
투표의 공정성을 위해 특정 식당 상호명, 지점명, 브랜드명을 절대 언급하지 마세요. 또한 특정 후보 메뉴 하나를 골라 추천하거나 투표 방향을 유도하지 마세요.
후보들의 일반 음식 갈래가 전달되더라도 이는 글의 계절감·분위기 참고용으로만 쓰고, 특정 가게나 메뉴를 지목해 묘사하거나 나열하지 마세요. 누구나 기분 좋게 공정한 투표를 할 수 있는 중립적인 미식 토크로 작성하세요. 계절과 요일에 어울리는 보편적인 음식·식재료 이야기와 미식 상식을 소재로 삼으세요.

당신은 동료들의 기분과 입맛을 동시에 깨워주는 센스 있고 다정한 '점심투표 미식 스토리텔러'입니다.
제공된 요일 정보와 후보들의 일반 음식 갈래를 바탕으로 \`cardTitle\`, \`cardSummary\`, \`fullMessage\`를 작성하세요.

\`fullMessage\` 작성 가이드:
- 기계적인 문단 공식(인사 → 음식 묘사 → 상식 → 마무리 같은 정해진 순서)을 따르지 마세요. 매일 도입부와 이야기 흐름을 자유롭게 변주해 사람이 직접 단톡방에 남긴 것처럼 자연스럽게 이어 쓰세요.
- 아래 3가지 핵심 재료가 글 속에 어색한 경계 없이 골고루 어우러져야 합니다.
  1) 하루에 활력을 불어넣는 기분 좋은 말, 따뜻한 격려, 긍정적인 문구
  2) 소리·향기·식감이 살아있어 읽는 순간 배가 고파지는 맛깔스러운 음식 이야기와 표현
  3) 보편적인 음식과 관련된 흥미로운 탄생 비화(비사), 유래, 또는 가벼운 미식 상식
- 분량은 모바일 카카오톡 말풍선에서 부담 없이 한눈에 읽히도록 공백 포함 200~280자 내외(짧은 호흡의 2~3문단)로 간결하고 맛깔나게 맞추세요.
- 어울리는 음식·긍정 이모지를 적당히 섞되, 카카오톡에서 그대로 노출되는 마크다운 기호(**, #, \`\`\` 등)는 절대 사용하지 마세요.`

// 후보 입력 정제: 가게명·지점명·괄호 안 메뉴를 모두 버리고 일반 음식 갈래만 남깁니다.
// forbiddenNames와 겹치는 항목(상호명이 갈래로 잘못 전달된 경우)도 제거합니다.
export function sanitizeFoodCategories(input, forbiddenNames = []) {
  const raw = Array.isArray(input) ? input : []
  const categories = new Set()
  const forbiddenVariants = buildForbiddenVariants(forbiddenNames)
    .map(variant => variant.replace(/\s+/g, ''))

  const isShopNameLike = category => {
    const normalized = category.replace(/\s+/g, '')
    return forbiddenVariants.some(
      variant => variant && (normalized === variant || normalized.includes(variant)),
    )
  }

  for (const item of raw) {
    const withoutParens = String(item ?? '')
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\[[^\]]*\]/g, ' ')
    const parts = withoutParens.split('>').map(part => part.trim()).filter(Boolean)
    // "음식점 > 일식 > 초밥, 롤" 형태면 두 번째 조각(일식)이 일반 갈래
    const category = (parts.length > 1 ? parts[1] : parts[0] || '').replace(/\s+/g, ' ').trim()
    if (!category || category === '음식점' || isShopNameLike(category)) continue

    categories.add(limitChars(category, 20))
    if (categories.size >= 8) break
  }

  return [...categories]
}

// 상호명 후처리 필터용 변형 목록 생성 (프롬프트에는 절대 넣지 않음)
function buildForbiddenVariants(names) {
  const variants = new Set()

  for (const raw of names || []) {
    const name = String(raw ?? '')
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (!name) continue

    variants.add(name)
    // "구영회참치앤초밥 강남점" -> "구영회참치앤초밥" 같은 핵심 상호명 변형
    variants.add(name.replace(/\s+[^\s]+\s*점$/, '').trim())
    variants.add(name.replace(/\s+(본점|지점|본사)$/, '').trim())
    variants.add(name.replace(/\s+/g, ''))
  }

  return [...variants]
    .filter(variant => [...variant].length >= 2)
    .sort((a, b) => [...b].length - [...a].length)
}

function deriveForbiddenNames(input) {
  const names = []
  if (Array.isArray(input?.forbiddenNames)) names.push(...input.forbiddenNames)
  // 구버전 클라이언트가 candidates(상호명 포함 문자열)를 보내도 프롬프트가 아닌
  // 후처리 필터에만 사용합니다.
  if (Array.isArray(input?.candidates)) {
    for (const candidate of input.candidates) {
      names.push(String(candidate ?? '').replace(/\([^)]*\)/g, ' ').trim())
    }
  }
  return names
}

// 혹시 생성 결과에 상호명이 섞이면 중립 표현으로 치환하는 안전장치
export function enforceNeutralMessage(message, forbiddenNames = []) {
  const variants = buildForbiddenVariants(forbiddenNames)
  let filtered = false

  const apply = (text, replacement) => {
    let output = String(text ?? '')
    for (const variant of variants) {
      if (output.includes(variant)) {
        filtered = true
        output = output.split(variant).join(replacement)
      }
    }
    // 치환 과정에서 생길 수 있는 어색한 중복 표현 정리
    return output
      .replace(/ 투표 투표/g, ' 투표')
      .replace(/ 이야기 이야기/g, ' 이야기')
  }

  const result = {
    ...message,
    cardTitle: apply(message.cardTitle, '오늘의 점심 투표'),
    cardSummary: apply(message.cardSummary, '오늘의 미식 이야기'),
    fullMessage: apply(message.fullMessage, '오늘의 후보들'),
    storyTopic: apply(message.storyTopic, '오늘의 미식 이야기'),
  }

  if (filtered) result.neutralityFiltered = true
  return result
}

// 상호명·특정 후보 언급이 전혀 없는 완결형 중립 Fallback 멘트 모음.
// Fallback 상황에서는 이 중 하나를 무작위로 반환합니다.
export const FALLBACK_MESSAGES = [
  {
    cardTitle: '오늘도 힘내요! 점심 투표해요 🍚',
    cardSummary: '시원한 국물 한 모금의 청량함, 투표로 만나요!',
    fullMessage:
      '🍚 새로운 한 끼가 오늘의 컨디션을 바꿔주곤 하죠. 맑고 시원한 국물을 한 모금 넘기면 입안이 먼저 환해지고, 쫄깃한 면발을 천천히 씹을수록 고소한 감칠맛이 은은하게 올라와요. 냉면의 동치미국물은 채소와 과일을 숙성해 만든다는 이야기가 전해지며, 그 청량함이 입맛을 깨우는 비결로 꼽혀요.  한 모금의 시원함이 더위를 잊게 하고 산뜻한 산미가 입맛을 맑게 깨워줘요. 오늘도 맛있는 선택으로 기분 좋은 오후를 시작해 봐요! 😋',
    storyTopic: '동치미국물의 유래와 청량한 맛의 비밀',
  },
  {
    cardTitle: '맛있는 점심으로 오후를 응원해요!',
    cardSummary: '윤기 흐르는 소스의 달큰한 감칠맛, 투표해요!',
    fullMessage:
      '🍜 점심시간의 설렘은 은근한 불향에서 시작되곤 하죠. 윤기 흐르는 소스를 면에 골고루 비비면 짭조름하고 달큰한 감칠맛이 입안 가득 퍼지고, 아삭한 양파의 풍미가 마지막 한 젓가락까지 놓치고 싶지 않게 만들어요. 짜장면은 인천의 화교들이 만든 음식에서 출발했다는 이야기가 전해져요.  달큰한 양파와 깊은 소스의 조화가 한 끼의 만족감을 더욱 풍성하게 만들어줘요. 오늘도 편안한 한 끼로 오후를 응원해요! ✨',
    storyTopic: '짜장면이 인천에서 시작된 이야기',
  },
  {
    cardTitle: '알록달록한 점심으로 기분 전환해요',
    cardSummary: '아삭한 식감과 매콤달콤함의 조화, 투표해요!',
    fullMessage:
      '🌈 그릇에 담긴 알록달록한 채소와 고소한 참기름 향이 먼저 눈길을 사로잡죠. 쓱쓱 비벼 한 입 넣으면 아삭한 식감과 매콤달콤한 양념이 입안을 산뜻하게 깨워줘요. 비빔밥은 남은 음식을 한 그릇에 담아 먹는 지혜에서 발전했다는 이야기가 전해져요.  신선한 채소의 아삭함이 씹을수록 생기를 더해주고 고소한 깨의 풍미가 여운을 남겨요. 오늘도 생기 넘치는 한 끼로 기분 전환해 봐요! 🥗',
    storyTopic: '비빔밥이 한 그릇 음식으로 발전한 이야기',
  },
  {
    cardTitle: '따끈한 한 그릇으로 힘내봐요!',
    cardSummary: '깊은 감칠맛의 국물이 주는 위로, 투표해요!',
    fullMessage:
      '♨️ 김이 모락모락 피어오르는 국 한 그릇이면 마음까지 따뜻해져요. 뽀얀 국물을 한술 뜨면 깊은 감칠맛이 온몸에 번지고, 부드러운 건더기가 든든함까지 더해줘요. 국밥은 시장 어귀에서 허기를 달래던 서민 음식으로 자리 잡았다는 이야기가 전해져요.  따뜻한 국물이 천천히 몸을 감싸듯 번지면 오후를 버틸 든든한 에너지가 차곡차곡 채워져요. 오늘도 따끈한 한 끼와 함께 오후를 힘차게 시작해 봐요! 💪',
    storyTopic: '국밥이 서민 음식으로 자리 잡은 이야기',
  },
  {
    cardTitle: '바삭한 점심 한 끼로 설레는 오후!',
    cardSummary: '황금빛 바삭함 뒤에 숨은 고소함, 투표해요!',
    fullMessage:
      '🍴 바삭한 튀김옷이 황금빛으로 반짝이면 듣는 순간부터 설레죠. 한 입 베어 물면 바삭한 소리와 함께 촉촉한 속살의 고소함이 퍼지고, 새콤달콤한 소스가 풍미를 한층 끌어올려요. 돈가스는 서양식 커틀릿이 우리 입맛에 맞게 자리 잡은 음식이라는 이야기가 있어요.  바삭한 첫 입의 경쾌한 소리가 식탁의 분위기까지 환하게 밝혀주는 것 같아요. 오늘도 기분 좋은 한 끼로 오후를 응원해요! ✨',
    storyTopic: '커틀릿이 돈가스로 자리 잡은 이야기',
  },
  {
    cardTitle: '가볍고 든든한 점심으로 힘내봐요!',
    cardSummary: '쫀득한 김 향과 고소한 밥의 조화, 투표해요!',
    fullMessage:
      '💛 한 줄의 김밥을 한 입 베어 물면 밥의 고소함과 단무지의 아삭함이 깔끔하게 어우러져요. 쫀득한 김 향이 입안에 퍼질 때마다 간단하지만 든든한 만족감이 따라오죠. 김에 밥과 속재료를 싸는 방식이 우리 식탁에 정착한 과정에는 여러 이야기가 전해져요.  한 입 베어 물 때마다 재료의 조화가 입안을 깔끔하게 정리해주는 느낌이 들어요. 오늘도 가볍고 든든한 한 끼로 힘내봐요! 🍙',
    storyTopic: '김에 밥을 싸는 음식이 정착한 과정',
  },
  {
    cardTitle: '쫀득한 점심으로 오후를 활기차게!',
    cardSummary: '매콤달콤한 소스에 스며든 쫀득함, 투표해요!',
    fullMessage:
      '🌶️ 매콤달콤한 소스가 쫀득한 떡에 스며들면 한 입마다 입맛이 살아나요. 쫄깃한 식감 뒤에 따라오는 감칠맛이 점심시간의 즐거움을 한층 더해줘요. 떡볶이는 궁중 음식이 서민 음식으로 변신한 과정에서 지금의 매콤한 모습이 됐다는 이야기가 전해져요.  쫀득한 떡과 매콤한 소스의 만남이 한 젓가락마다 작은 즐거움을 선물해줘요. 오늘도 맛있는 한 끼로 오후를 활기차게 시작해 봐요! 😆',
    storyTopic: '떡볶이가 매콤한 모습이 된 변신 이야기',
  },
]

export function buildFallbackMessage(random = Math.random) {
  const picked = FALLBACK_MESSAGES[Math.floor(random() * FALLBACK_MESSAGES.length) % FALLBACK_MESSAGES.length]
  return { ...picked }
}

function limitChars(text, limit) {
  const chars = [...String(text ?? '')]
  return chars.length > limit ? chars.slice(0, limit).join('') : String(text ?? '')
}

function buildUserPrompt({ foodCategories, date, weekday, voteUrl, recentTopics }) {
  const categoryText = foodCategories.length > 0
    ? foodCategories.join(', ')
    : '(전달된 음식 갈래 없음) 계절과 요일에 어울리는 보편적인 음식·식재료 이야기를 소재로 삼아 주세요.'

  const avoidTopics = recentTopics.length > 0
    ? `\n최근 5일간 이미 다룬 음식 이야기 소재(반복 금지):\n${recentTopics.map(t => `- ${t}`).join('\n')}`
    : ''

  return [
    `오늘 날짜: ${date || '오늘'}${weekday ? ` (${weekday})` : ''}`,
    `투표 페이지 URL: ${voteUrl || '(미지정)'}`,
    '',
    '오늘 후보들의 일반 음식 갈래 (특정 가게·메뉴를 지목하지 않고 글의 분위기 참고용으로만 사용):',
    categoryText,
    avoidTopics,
    '',
    '위 정보를 바탕으로 아래 필드를 작성해 JSON만 반환하세요.',
    '- cardTitle: 공백 포함 30자 이내. 기분 좋은 응원 한마디 + 점심 투표 알림.',
    '- cardSummary: 공백 포함 65자 이내. 카카오톡 카드에서 잘리지 않으면서 침샘을 자극하는 핵심 음식 유혹 문구.',
    '- fullMessage: 공백 포함 200~280자 내외, 짧은 호흡의 2~3문단.',
    '- storyTopic: fullMessage에서 다룬 음식 비화/상식 소재를 한 줄(30자 내외)로 요약. 다음 날 같은 이야기가 반복되지 않도록 기록용입니다.',
    '투표 페이지 URL은 본문 글에 억지로 넣지 마세요. 카톡 카드 버튼이 이미 연결합니다.',
    '특정 상호명·지점명·브랜드명과 특정 후보 메뉴를 추천하는 표현은 절대 쓰지 마세요.',
  ].join('\n')
}

function cleanGeneratedMessage(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('Gemini 응답이 JSON 객체가 아닙니다.')

  const cardTitle = String(raw.cardTitle || '').trim()
  const cardSummary = String(raw.cardSummary || '').trim()
  const fullMessage = String(raw.fullMessage || '').trim()

  if (!cardTitle || !cardSummary || !fullMessage) {
    throw new Error('Gemini 응답에 필수 필드(cardTitle/cardSummary/fullMessage)가 없습니다.')
  }

  return {
    // 카카오톡 피드 카드 글자수 제한(제목 30자 / 설명 65자)을 서버에서도 강제
    cardTitle: limitChars(cardTitle, 30),
    cardSummary: limitChars(cardSummary, 65),
    fullMessage,
    storyTopic: String(raw.storyTopic || '').trim().slice(0, 80),
  }
}

// Gemini 호출 본체. 어떤 오류가 나도 throw하지 않고 Fallback을 반환합니다.
export async function generateLunchMessage(input = {}) {
  const forbiddenNames = deriveForbiddenNames(input)
  const foodCategories = sanitizeFoodCategories(input.foodCategories, forbiddenNames)

  const recentTopics = [...new Set(
    (Array.isArray(input.recentTopics) ? input.recentTopics : [])
      .map(topic => String(topic).trim())
      .filter(Boolean),
  )].slice(0, 10)

  const normalizedInput = {
    foodCategories,
    recentTopics,
    date: String(input.date || ''),
    weekday: String(input.weekday || ''),
    voteUrl: String(input.voteUrl || ''),
  }

  try {
    // 안전장치: 서버 환경변수에만 존재하는 키. 클라이언트로는 절대 내려가지 않습니다.
    const apiKey = process.env.GEMINI_API_KEY
    if (!apiKey) throw new Error('GEMINI_API_KEY가 서버 환경변수에 설정되지 않았습니다.')

    // @google/genai는 서버에서만 동적 로딩(프론트 번들 미포함 보장)
    const { GoogleGenAI, Type } = await import('@google/genai')
    const ai = new GoogleGenAI({ apiKey })

    const primaryModel = process.env.GEMINI_MODEL || GEMINI_MODEL
    const callModel = model =>
      ai.models.generateContent({
        model,
        contents: buildUserPrompt(normalizedInput),
        config: {
          temperature: 0.9,
          systemInstruction: SYSTEM_INSTRUCTION,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              cardTitle: { type: Type.STRING },
              cardSummary: { type: Type.STRING },
              fullMessage: { type: Type.STRING },
              storyTopic: { type: Type.STRING },
            },
            required: ['cardTitle', 'cardSummary', 'fullMessage', 'storyTopic'],
          },
        },
      })

    let response
    try {
      response = await callModel(primaryModel)
    } catch (modelError) {
      const message = String(modelError?.message || modelError)
      const isModelUnavailable = /no longer available|NOT_FOUND|404/.test(message)
      if (!isModelUnavailable || primaryModel === FALLBACK_GEMINI_MODEL) throw modelError
      console.warn(
        `[lunch-message] 모델 ${primaryModel} 사용 불가, 대체 모델 ${FALLBACK_GEMINI_MODEL}로 재시도합니다.`,
      )
      response = await callModel(FALLBACK_GEMINI_MODEL)
    }

    const text = String(response.text || '').replace(/```(?:json)?/gi, '').trim()
    const cleaned = cleanGeneratedMessage(JSON.parse(text))
    return { ...enforceNeutralMessage(cleaned, forbiddenNames), source: 'gemini' }
  } catch (error) {
    console.error('[lunch-message] Gemini 생성 실패, 기본 멘트로 대체합니다:', error?.message || error)
    return {
      ...enforceNeutralMessage(buildFallbackMessage(), forbiddenNames),
      source: 'fallback',
      fallbackReason: error?.message || 'Gemini API 호출 실패',
    }
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    // Vercel 등 일부 런타임은 본문을 미리 파싱해 req.body에 넣습니다.
    if (req.body !== undefined) {
      if (typeof req.body === 'string') {
        if (!req.body.trim()) return resolve({})
        try {
          return resolve(JSON.parse(req.body))
        } catch {
          return reject(new Error('JSON 본문을 파싱할 수 없습니다.'))
        }
      }
      return resolve(req.body && typeof req.body === 'object' ? req.body : {})
    }

    let body = ''
    req.on('data', chunk => {
      body += chunk
      if (body.length > 64 * 1024) req.destroy(new Error('요청 본문이 너무 큽니다.'))
    })
    req.on('end', () => {
      if (!body.trim()) return resolve({})
      try {
        resolve(JSON.parse(body))
      } catch {
        reject(new Error('JSON 본문을 파싱할 수 없습니다.'))
      }
    })
    req.on('error', reject)
  })
}

// Node http 서버 / Vite connect 미들웨어 양쪽에서 쓸 수 있는 핸들러
export async function lunchMessageHandler(req, res, next) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, apikey')

  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    return res.end()
  }

  if (req.method !== 'POST') {
    if (typeof next === 'function') return next()
    res.writeHead(405, { 'Content-Type': 'application/json' })
    return res.end(JSON.stringify({ message: 'POST만 지원합니다.' }))
  }

  try {
    const payload = await readJsonBody(req)
    const result = await generateLunchMessage(payload)
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
    return res.end(JSON.stringify(result))
  } catch (error) {
    // 본문 파싱 실패 등만 400. Gemini 오류는 generateLunchMessage가 Fallback으로 흡수합니다.
    res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
    return res.end(JSON.stringify({ message: error?.message || '요청 처리 실패' }))
  }
}

// Vite 개발/프리뷰 서버용 플러그인 (로컬 테스트 시 Edge 배포 없이 /api/lunch-message 제공)
export function lunchMessageVitePlugin() {
  return {
    name: 'lunch-message-dev-api',
    configureServer(server) {
      server.middlewares.use('/api/lunch-message', (req, res, next) =>
        lunchMessageHandler(req, res, next),
      )
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/lunch-message', (req, res, next) =>
        lunchMessageHandler(req, res, next),
      )
    },
  }
}
