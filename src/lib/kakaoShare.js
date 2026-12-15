// 공식 Kakao JavaScript SDK v2 로더 + Kakao.Share.sendDefault 피드 공유
// 스크립트 태그는 index.html에도 선언돼 있고, 없으면 여기서 동적 로드합니다.
// (기존 App.jsx가 카카오맵 SDK를 동적 로드하는 패턴과 동일)

const KAKAO_JS_SDK_URL = 'https://t1.kakaocdn.net/kakao_js_sdk/2.7.4/kakao.min.js'

// localhost에서도 카카오 서버가 긁어갈 수 있는 외부 고화질 음식 이미지.
// 환경변수 VITE_SHARE_IMAGE_URL 로 교체 가능.
const DEFAULT_SHARE_IMAGE_URL =
  'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?q=80&w=1200&auto=format&fit=crop'

let sdkLoadPromise = null

function getKakaoJavaScriptKey() {
  return (
    import.meta.env.VITE_KAKAO_JAVASCRIPT_KEY?.trim() ||
    import.meta.env.VITE_KAKAO_JS_KEY?.trim() ||
    ''
  )
}

export function getShareImageUrl() {
  return import.meta.env.VITE_SHARE_IMAGE_URL?.trim() || DEFAULT_SHARE_IMAGE_URL
}

function loadKakaoShareSdk() {
  if (window.Kakao?.Share) return Promise.resolve(window.Kakao)

  if (!sdkLoadPromise) {
    sdkLoadPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[src="${KAKAO_JS_SDK_URL}"]`)

      const onLoad = () => {
        if (window.Kakao?.Share) resolve(window.Kakao)
        else reject(new Error('Kakao SDK가 로드됐지만 Kakao.Share를 찾을 수 없습니다.'))
      }

      if (existing) {
        existing.addEventListener('load', onLoad, { once: true })
        existing.addEventListener('error', () => reject(new Error('Kakao SDK 로드에 실패했습니다.')), { once: true })
        // index.html 태그가 이미 로드 완료된 경우
        if (window.Kakao?.Share) onLoad()
        return
      }

      const script = document.createElement('script')
      script.src = KAKAO_JS_SDK_URL
      script.async = true
      script.onload = onLoad
      script.onerror = () => reject(new Error('Kakao SDK 스크립트(kakao.min.js) 로드에 실패했습니다.'))
      document.head.appendChild(script)
    }).catch(error => {
      sdkLoadPromise = null
      throw error
    })
  }

  return sdkLoadPromise
}

export async function initKakaoShare() {
  const appKey = getKakaoJavaScriptKey()
  if (!appKey) {
    throw new Error(
      '카카오 JavaScript 키가 없습니다. .env.local의 VITE_KAKAO_JAVASCRIPT_KEY를 설정해 주세요.',
    )
  }

  const Kakao = await loadKakaoShareSdk()

  if (!Kakao.isInitialized()) {
    Kakao.init(appKey)
  }

  return Kakao
}

function limitChars(text, limit) {
  const chars = [...String(text || '')]
  return chars.length > limit ? chars.slice(0, limit).join('') : String(text || '')
}

// 카카오톡 피드(Feed) 카드 전송
export async function shareVoteCard({ cardTitle, cardSummary, voteUrl }) {
  const Kakao = await initKakaoShare()

  if (!Kakao.Share?.sendDefault) {
    throw new Error('이 브라우저에서 Kakao.Share.sendDefault를 사용할 수 없습니다.')
  }

  const link = { mobileWebUrl: voteUrl, webUrl: voteUrl }

  return new Promise((resolve, reject) => {
    try {
      const result = Kakao.Share.sendDefault({
        objectType: 'feed',
        content: {
          title: limitChars(cardTitle, 30),
          description: limitChars(cardSummary, 65),
          imageUrl: getShareImageUrl(),
          imageWidth: 800,
          imageHeight: 400,
          link,
        },
        buttons: [
          {
            title: '점심 투표하러 가기',
            link,
          },
        ],
        fail: error => reject(error),
      })

      if (result && typeof result.then === 'function') {
        result.then(resolve, reject)
      } else {
        resolve()
      }
    } catch (error) {
      reject(error)
    }
  })
}
