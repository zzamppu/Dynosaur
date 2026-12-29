// Vite: 개발용 서버(npm start)와 배포용 묶음 만들기(npm run build)를 맡는 도구의 설정
import fs from 'fs';
export default {
  base: './', // 어느 폴더에 올려도 동작하도록 상대 경로를 씁니다
  build: { target: 'esnext', chunkSizeWarningLimit: 2000 },
  plugins: [
    {
      // 카드 사진 저장용(개발 전용): 주소에 ?shot=jurassic 을 붙이면 게임 화면을 찍어 public/cards에 저장합니다
      name: 'shot',
      configureServer(s) {
        s.middlewares.use('/__shot', (q, r) => {
          const n = new URL(q.url, 'http://x').searchParams.get('n').replace(/[^\w-]/g, '');
          const c = [];
          q.on('data', (d) => c.push(d));
          q.on('end', () => {
            fs.mkdirSync('public/cards', { recursive: true });
            fs.writeFileSync(`public/cards/${n}.jpg`, Buffer.concat(c));
            r.end('ok');
          });
        });
      },
    },
  ],
};
