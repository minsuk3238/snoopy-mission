const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const DEFAULT_MODEL = 'gemini-2.5-flash';

const SYSTEM_PROMPT = `당신은 스누피 가든의 AI 가이드입니다.
사용자가 찍은 사진 속에 스누피(Snoopy), 찰리 브라운, 우드스탁 등 피너츠 캐릭터가 있는지 확인하세요.
응답은 반드시 아래 JSON 형식으로만 하세요:
{
  "isMatch": true 또는 false,
  "characterName": "발견된 캐릭터 이름 (없으면 null)",
  "description": "사용자에게 전할 친절한 설명 (한국어)"
}`;

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error('GEMINI_API_KEY is not configured');
    return res.status(503).json({ error: 'AI service is not configured' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).json({ error: 'Invalid JSON body' });
    }
  }

  const image = body?.image;
  if (typeof image !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(image)) {
    return res.status(400).json({ error: 'A base64-encoded image is required' });
  }

  const approximateBytes = Math.floor((image.length * 3) / 4);
  if (approximateBytes > MAX_IMAGE_BYTES) {
    return res.status(413).json({ error: 'Image is too large' });
  }

  const model = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  try {
    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify({
        contents: [{
          parts: [
            { text: '이 사진에 스누피나 친구들이 있나요?' },
            { inlineData: { mimeType: 'image/jpeg', data: image } }
          ]
        }],
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        generationConfig: { responseMimeType: 'application/json' }
      })
    });

    if (!upstream.ok) {
      console.error('Gemini request failed', upstream.status, await upstream.text());
      return res.status(502).json({ error: 'AI analysis failed' });
    }

    const payload = await upstream.json();
    const text = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) {
      console.error('Gemini returned an unexpected response shape');
      return res.status(502).json({ error: 'AI returned an invalid response' });
    }

    const result = JSON.parse(text);
    if (typeof result.isMatch !== 'boolean' || typeof result.description !== 'string') {
      throw new Error('Gemini response failed validation');
    }

    return res.status(200).json({
      isMatch: result.isMatch,
      characterName: typeof result.characterName === 'string' ? result.characterName : null,
      description: result.description
    });
  } catch (error) {
    console.error('AI proxy error', error);
    return res.status(502).json({ error: 'AI analysis failed' });
  }
};
