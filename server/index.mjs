// 독립 Node 서버 진입점 (Vercel 대신 이 서버를 로컬/별도 환경에서 띄울 때 사용)
//
// 실행: npm run server   (.env.local 에서 GEMINI_API_KEY를 읽습니다)
// 프론트엔드는 .env.local 의 VITE_LUNCH_MESSAGE_API_URL 로 이 서버를 가리키면 됩니다.
//   예) VITE_LUNCH_MESSAGE_API_URL=http://localhost:8787/api/lunch-message
import { createServer } from 'node:http'
import process from 'node:process'
import { lunchMessageHandler } from './lunch-message.mjs'

for (const file of ['.env.local', '.env']) {
  try {
    process.loadEnvFile(file)
  } catch {
    // 파일이 없으면 무시 (호스팅 환경변수 사용)
  }
}

const port = Number(process.env.PORT || 8787)

createServer((req, res) => {
  if (req.url?.startsWith('/api/lunch-message')) {
    lunchMessageHandler(req, res)
  } else {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ message: 'Not Found' }))
  }
}).listen(port, () => {
  console.log(`🍚 lunch-message API 서버 실행 중: http://localhost:${port}/api/lunch-message`)
  console.log(`   GEMINI_API_KEY 설정 여부: ${process.env.GEMINI_API_KEY ? '설정됨' : '미설정(Fallback 응답)'}`)
})
