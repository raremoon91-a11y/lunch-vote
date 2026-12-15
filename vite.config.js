import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import process from 'node:process'
import { lunchMessageVitePlugin } from './server/lunch-message.mjs'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // GEMINI_API_KEY는 서버 전용 키라 브라우저(import.meta.env)로는 노출하지 않고
  // 이 Node 프로세스(process.env)로만 넘깁니다. (프론트 번들 미포함)
  const env = loadEnv(mode, process.cwd(), '')
  // VITE_ 접두사가 없는 서버 전용 키도 .env.local에서 읽어 개발 미들웨어(Node
  // 프로세스)에 전달합니다. 키가 있으면 빈 값으로 덮지 않도록 존재할 때만 대입합니다.
  if (Object.prototype.hasOwnProperty.call(env, 'GEMINI_API_KEY')) {
    process.env.GEMINI_API_KEY = env.GEMINI_API_KEY
  }

  return {
    plugins: [
      react(),
      // 로컬 개발용 백엔드: POST /api/lunch-message -> Gemini (server/lunch-message.mjs)
      // 운영 배포 시에는 Supabase Edge Function 또는 server/index.mjs 를 사용합니다.
      lunchMessageVitePlugin(),
    ],
  }
})
