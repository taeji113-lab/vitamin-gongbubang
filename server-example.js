/**
 * 공부방 학습관리 앱 - 백엔드 예제 (Node.js + Express)
 *
 * 설치:  npm i express cors solapi node-cron
 * 실행:  SOLAPI_KEY=... SOLAPI_SECRET=... SENDER=0212345678 TOSS_SECRET=test_sk_... node server-example.js
 *
 * 역할
 *  1) /api/messages      : 앱에서 보낸 등하원/리포트/결제 알림을 학부모 휴대폰으로 실제 발송 (솔라피 SMS/LMS, 알림톡 전환 가능)
 *  2) /payments/success  : 토스페이먼츠 결제 승인(confirm) - 시크릿 키는 반드시 서버에만 보관
 *  3) node-cron          : 매주 금요일 18시 주간 학습리포트 자동 발송 (DB 연동 시)
 *
 * 주의: 발신번호는 솔라피 콘솔에서 사전 등록해야 발송됩니다 (전기통신사업법).
 *       알림톡은 카카오 비즈채널 + 템플릿 사전 승인이 필요합니다.
 */
const express = require('express');
const cors = require('cors');
const cron = require('node-cron');
const { SolapiMessageService } = require('solapi');

const app = express();
app.use(cors());
app.use(express.json());

const sms = new SolapiMessageService(process.env.SOLAPI_KEY, process.env.SOLAPI_SECRET);
const SENDER = (process.env.SENDER || '').replace(/-/g, '');
const TOSS_SECRET = process.env.TOSS_SECRET || '';

// ---------- 1) 문자 발송 ----------
app.post('/api/messages', async (req, res) => {
  const { type, to = [], text } = req.body;
  if (!to.length || !text) return res.status(400).json({ error: 'to, text 필요' });
  try {
    const messages = to.map((num) => ({
      to: num.replace(/-/g, ''),
      from: SENDER,
      text, // 90byte 초과 시 자동으로 LMS 처리
      // 알림톡 사용 시:
      // kakaoOptions: { pfId: process.env.KAKAO_PFID, templateId: TEMPLATE[type], variables: {...} }
    }));
    const result = await sms.send(messages);
    console.log(`[${type}]`, to.join(','), result.groupInfo?.count);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});

// ---------- 2) 토스페이먼츠 결제 승인 ----------
// 결제창 성공 시 successUrl?paymentKey=...&orderId=...&amount=... 로 리다이렉트됨
app.get('/payments/success', async (req, res) => {
  const { paymentKey, orderId, amount } = req.query;
  // TODO: DB의 청구금액과 amount가 같은지 반드시 검증 (위변조 방지)
  const r = await fetch('https://api.tosspayments.com/v1/payments/confirm', {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(TOSS_SECRET + ':').toString('base64'),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ paymentKey, orderId, amount: Number(amount) }),
  });
  const data = await r.json();
  if (!r.ok) return res.status(400).send('결제 승인 실패: ' + data.message);
  // TODO: DB에 결제완료 저장 + 학부모에게 결제완료 문자 발송
  res.send(`<h2>결제가 완료되었습니다</h2><p>${data.orderName} / ${Number(data.totalAmount).toLocaleString()}원</p>`);
});
app.get('/payments/fail', (req, res) => res.status(400).send('결제 실패: ' + req.query.message));

// 결제 취소(환불)
app.post('/payments/:paymentKey/cancel', async (req, res) => {
  const r = await fetch(`https://api.tosspayments.com/v1/payments/${req.params.paymentKey}/cancel`, {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from(TOSS_SECRET + ':').toString('base64'), 'Content-Type': 'application/json' },
    body: JSON.stringify({ cancelReason: req.body.reason || '학부모 요청' }),
  });
  res.status(r.status).json(await r.json());
});

// ---------- 3) 주간 리포트 자동 발송 (매주 금 18:00, 한국시간) ----------
cron.schedule('0 18 * * 5', async () => {
  // TODO: DB에서 이번 주 작성완료 & 미발송 리포트 조회 → 학부모 번호로 발송 → sent=true 저장
  console.log('주간 리포트 자동 발송 실행', new Date().toISOString());
}, { timezone: 'Asia/Seoul' });

app.listen(3000, () => console.log('server on :3000'));
