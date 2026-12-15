// Vercel Serverless Function: POST /api/lunch-message
//
// Vercel 프로젝트 환경변수(Settings > Environment Variables)에 등록한
// GEMINI_API_KEY를 서버 프로세스(process.env)에서만 읽습니다.
// (VITE_ 접두사를 붙이면 브라우저 번들에 노출되므로 절대 붙이지 않습니다.)
// 실제 생성 로직은 server/lunch-message.mjs 를 공유합니다.
// 로컬 개발에서는 Vite 미들웨어가 같은 경로를 제공하므로 코드가 동일하게 동작합니다.
import { lunchMessageHandler } from '../server/lunch-message.mjs'

export default function handler(req, res) {
  return lunchMessageHandler(req, res)
}
