import { useEffect, useRef, useState } from 'react'

import { shareVoteCard } from '../lib/kakaoShare'
import {
  buildLocalFallbackMessage,
  fetchRecentStoryTopics,
  generateLunchMessage,
  getVoteUrl,
  saveTodayLunchMessage,
} from '../lib/lunchMessage'

const COPY_TOAST_MESSAGE = '멘트가 복사되었습니다! 카드 전송 후 단톡방에 붙여넣어 주세요'

async function copyToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }

  // Clipboard API가 없는 구형 브라우저 폴백
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  textarea.select()
  try {
    if (!document.execCommand('copy')) throw new Error('execCommand copy 실패')
  } finally {
    document.body.removeChild(textarea)
  }
}

// Fallback 사유를 화면 배지 아래에 짧게 보여주기 위한 라벨 변환
function toFallbackReasonLabel(reason) {
  const text = String(reason || '').trim()
  if (!text) return ''
  if (text.includes('GEMINI_API_KEY')) {
    return '사유: 서버에 GEMINI_API_KEY가 설정되지 않았어요'
  }
  const chars = [...text]
  return `사유: ${chars.length > 60 ? `${chars.slice(0, 60).join('')}…` : text}`
}

export default function LunchMessagePanel({
  foodCategories = [],
  forbiddenNames = [],
  todayMessage = null,
  onTodayMessageSaved,
}) {
  const [cardTitle, setCardTitle] = useState('')
  const [cardSummary, setCardSummary] = useState('')
  const [fullMessage, setFullMessage] = useState('')
  const [storyTopic, setStoryTopic] = useState('')
  const [source, setSource] = useState(null)
  const [fallbackReason, setFallbackReason] = useState('')
  const [isGenerating, setIsGenerating] = useState(false)
  const [isSharing, setIsSharing] = useState(false)
  const [toast, setToast] = useState('')

  // 오늘 이미 생성/편집한 내용이 있으면 저장본으로 덮어쓰지 않음
  const hasLocalMessageRef = useRef(false)
  // 오늘 다시 뽑기(draft)들 중 버려진 소재까지 기억해 같은 날 반복 방지
  const sessionTopicsRef = useRef([])
  const toastTimerRef = useRef(null)

  const showToast = message => {
    setToast(message)
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    toastTimerRef.current = setTimeout(() => setToast(''), 4200)
  }

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    }
  }, [])

  // 오늘 확정 저장된 멘트가 있으면 불러와 다시 공유할 수 있게 미리 채워 둡니다.
  useEffect(() => {
    if (!todayMessage || hasLocalMessageRef.current) return

    setCardTitle(todayMessage.cardTitle || '')
    setCardSummary(todayMessage.cardSummary || '')
    setFullMessage(todayMessage.fullMessage || '')
    setStoryTopic(todayMessage.storyTopic || '')
    setSource('saved')
    setFallbackReason('')
  }, [todayMessage])

  const applyMessage = message => {
    setCardTitle(message.cardTitle || '')
    setCardSummary(message.cardSummary || '')
    setFullMessage(message.fullMessage || '')
    setStoryTopic(message.storyTopic || '')
    setSource(message.source || 'gemini')
    setFallbackReason(message.fallbackReason || '')
    hasLocalMessageRef.current = true
  }

  const handleGenerate = async () => {
    if (isGenerating) return
    setIsGenerating(true)

    try {
      const dbTopics = await fetchRecentStoryTopics().catch(() => [])
      const recentTopics = [...sessionTopicsRef.current, ...dbTopics]

      const generated = await generateLunchMessage({
        foodCategories,
        forbiddenNames,
        recentTopics,
      })
      applyMessage(generated)

      if (generated.storyTopic) {
        sessionTopicsRef.current = [...sessionTopicsRef.current, generated.storyTopic]
      }

      if (generated.source === 'fallback') {
        showToast('AI 연결이 원활하지 않아 기본 멘트를 불러왔어요. 내용을 다듬어서 공유해 보세요!')
      } else {
        showToast('오늘의 점심 멘트가 생성됐어요! 내용을 확인하고 다듬어 보세요.')
      }
    } catch (error) {
      console.warn('멘트 생성 실패, 클라이언트 기본 멘트로 대체합니다:', error)
      applyMessage(buildLocalFallbackMessage())
      showToast('멘트 생성에 실패해 기본 멘트를 불러왔어요. 내용을 다듬어서 공유해 보세요!')
    } finally {
      setIsGenerating(false)
    }
  }

  const ensureMessage = () => {
    if (fullMessage.trim() && cardTitle.trim() && cardSummary.trim()) {
      return { cardTitle, cardSummary, fullMessage, storyTopic, source }
    }

    const fallback = buildLocalFallbackMessage()
    applyMessage(fallback)
    return fallback
  }

  // 확정 멘트 저장(오늘 배너 노출 + 내일 중복 방지 소재 기록).
  // 카카오 공유 팝업이 사용자 제스처로 열려야 하므로 저장은 병행하고 공유 직후 결과를 기다립니다.
  const saveConfirmedMessage = message => {
    return saveTodayLunchMessage(message, foodCategories)
      .then(saved => {
        if (saved) onTodayMessageSaved?.({ ...saved, source: 'saved' })
      })
      .catch(error => {
        console.warn('오늘의 점심 멘트 저장 실패 (lunch_messages 마이그레이션 확인):', error)
      })
  }

  const handleShareWithCopy = async () => {
    if (isSharing) return
    setIsSharing(true)

    try {
      const message = ensureMessage()

      let copied = true
      try {
        await copyToClipboard(message.fullMessage)
      } catch (error) {
        copied = false
        console.warn('멘트 클립보드 복사 실패:', error)
      }

      showToast(
        copied
          ? COPY_TOAST_MESSAGE
          : '클립보드 복사에 실패했어요. 멘트를 직접 복사해서 단톡방에 붙여넣어 주세요.',
      )

      const savePromise = saveConfirmedMessage(message)

      try {
        await shareVoteCard({
          cardTitle: message.cardTitle,
          cardSummary: message.cardSummary,
          voteUrl: getVoteUrl(),
        })
      } catch (error) {
        console.error('카카오톡 카드 공유 실패:', error)
        showToast(`카카오톡 공유에 실패했어요: ${error?.message || error}`)
      }

      await savePromise
    } finally {
      setIsSharing(false)
    }
  }

  const handleShareCardOnly = async () => {
    if (isSharing) return
    setIsSharing(true)

    try {
      const message = ensureMessage()
      const savePromise = saveConfirmedMessage(message)

      try {
        await shareVoteCard({
          cardTitle: message.cardTitle,
          cardSummary: message.cardSummary,
          voteUrl: getVoteUrl(),
        })
      } catch (error) {
        console.error('카카오톡 카드 공유 실패:', error)
        showToast(`카카오톡 공유에 실패했어요: ${error?.message || error}`)
      }

      await savePromise
    } finally {
      setIsSharing(false)
    }
  }

  const sourceBadge =
    source === 'gemini'
      ? { className: 'is-gemini', label: 'Gemini 실시간 생성' }
      : source === 'fallback'
        ? { className: 'is-fallback', label: '기본 멘트 (Fallback)' }
        : source === 'saved'
          ? { className: 'is-saved', label: '오늘 확정된 멘트' }
          : null

  return (
    <section className="lunch-share-panel" aria-label="오늘의 점심 멘트 생성 및 공유">
      <p className="lunch-share-panel__desc">
        {foodCategories.length > 0
          ? `가게 이름은 넣지 않고 ${foodCategories.join(', ')} 같은 일반 음식 갈래만 참고해 중립적인 점심 멘트를 만들어 단톡방에 공유해요.`
          : '가게 이름은 넣지 않고 계절과 요일에 어울리는 보편적인 음식 이야기로 중립적인 점심 멘트를 만들어요.'}
      </p>

      <button
        type="button"
        className="lunch-share-panel__generate-btn"
        onClick={handleGenerate}
        disabled={isGenerating}
      >
        {isGenerating ? '✨ 멘트 만드는 중...' : '✨ 오늘의 점심 멘트 생성 / 다시 뽑기'}
      </button>

      {sourceBadge && (
        <div className="lunch-source-badge-row">
          <span className={`lunch-source-badge ${sourceBadge.className}`}>
            {sourceBadge.label}
          </span>
          {source === 'fallback' &&
            toFallbackReasonLabel(fallbackReason) && (
              <span className="lunch-source-badge__reason">
                {toFallbackReasonLabel(fallbackReason)}
              </span>
            )}
        </div>
      )}

      <div className="lunch-share-panel__field">
        <label htmlFor="lunch-card-title">
          카카오 카드 제목 <span>({cardTitle.length}/30자)</span>
        </label>
        <input
          id="lunch-card-title"
          type="text"
          value={cardTitle}
          maxLength={30}
          placeholder="예: 오늘도 힘내요! 점심 투표해요 🍚"
          onChange={e => {
            hasLocalMessageRef.current = true
            setCardTitle(e.target.value)
          }}
        />
      </div>

      <div className="lunch-share-panel__field">
        <label htmlFor="lunch-card-summary">
          카카오 카드 요약 <span>({cardSummary.length}/65자)</span>
        </label>
        <input
          id="lunch-card-summary"
          type="text"
          value={cardSummary}
          maxLength={65}
          placeholder="예: 따끈한 국물의 위로, 투표로 만나요!"
          onChange={e => {
            hasLocalMessageRef.current = true
            setCardSummary(e.target.value)
          }}
        />
      </div>

      <div className="lunch-share-panel__field">
        <label htmlFor="lunch-full-message">
          점심 멘트 본문 <span>({fullMessage.length}자 · 권장 200~280자)</span>
        </label>
        <textarea
          id="lunch-full-message"
          value={fullMessage}
          rows={5}
          placeholder="멘트 생성 버튼을 누르면 이곳에서 바로 확인하고 수정할 수 있어요."
          onChange={e => {
            hasLocalMessageRef.current = true
            setFullMessage(e.target.value)
          }}
        />
      </div>

      <div className="lunch-share-panel__actions">
        <button
          type="button"
          className="lunch-share-panel__main-btn"
          onClick={handleShareWithCopy}
          disabled={isSharing}
        >
          💬 멘트 복사 + 카톡 투표카드 공유
        </button>
        <button
          type="button"
          className="lunch-share-panel__sub-btn"
          onClick={handleShareCardOnly}
          disabled={isSharing}
        >
          🃏 투표 카드만 바로 공유
        </button>
      </div>

      <p className="lunch-share-panel__hint">
        메인 버튼은 멘트를 클립보드에 복사한 뒤 카카오톡 카드 공유창을 열어요. 카드 전송 후
        단톡방 채팅창에 붙여넣으면 멘트 + 카드가 함께 전달됩니다.
      </p>

      {toast && (
        <div className="lunch-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </section>
  )
}
