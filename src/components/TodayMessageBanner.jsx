// 투표 페이지 상단 '오늘의 점심 한마디' 배너
// 카톡 카드의 [점심 투표하러 가기] 버튼을 눌러 들어온 동료가 가장 먼저 봅니다.
export default function TodayMessageBanner({ message }) {
  const fullMessage = message?.fullMessage || message?.full_message || ''

  if (!fullMessage.trim()) return null

  return (
    <aside className="today-message-banner" aria-label="오늘의 점심 한마디">
      <div className="today-message-banner__label">
        💬 오늘의 점심 한마디
        {message.date && (
          <span className="today-message-banner__date">{message.date}</span>
        )}
      </div>
      <p className="today-message-banner__body">{fullMessage}</p>
    </aside>
  )
}
