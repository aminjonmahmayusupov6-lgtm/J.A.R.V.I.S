require("dotenv").config();
const express = require("express");
const helmet = require("helmet");
const path = require("path");
const { GoogleGenAI } = require("@google/genai");

const app = express();
const PORT = process.env.PORT || 3000;
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/health", (_req, res) => res.json({
  ok: true, name: "AI Agent", provider: "Gemini",
  configured: Boolean(process.env.GEMINI_API_KEY),
  webSearch: true, conversationMemory: true
}));

app.post("/api/chat", async (req, res) => {
  try {
    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    if (!message) return res.status(400).json({ error: "Xabar yozing." });
    if (message.length > 12000) return res.status(400).json({ error: "Xabar juda uzun." });
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: "Gemini API kaliti serverga ulanmagan." });
    }

    const history = Array.isArray(req.body?.history) ? req.body.history.slice(-16) : [];
    const contents = history
      .filter(item => item && ["user", "model"].includes(item.role) && typeof item.text === "string")
      .map(item => ({ role: item.role, parts: [{ text: item.text.slice(0, 12000) }] }));
    contents.push({ role: "user", parts: [{ text: message }] });

    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const result = await ai.models.generateContent({
      model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
      contents,
      config: {
        systemInstruction: "Sen AI Agent nomli yordamchisan. Asosan o‘zbek tilida aniq, foydali va hurmat bilan javob ber. Suhbat tarixidagi xabarlarni hisobga ol. Kerak bo‘lsa Google Search orqali internetdan yangi ma’lumot qidir. Internetdan olingan ma’lumotlarda manbalarni ko‘rsat. Bilmagan narsangni to‘qib chiqarmagin.",
        tools: [{ googleSearch: {} }]
      }
    });

    const candidate = result.candidates?.[0];
    const grounding = candidate?.groundingMetadata;
    const sources = (grounding?.groundingChunks || [])
      .filter(chunk => chunk.web?.uri)
      .map(chunk => ({ title: chunk.web.title || chunk.web.uri, url: chunk.web.uri }))
      .filter((item, index, arr) => arr.findIndex(x => x.url === item.url) === index)
      .slice(0, 8);

    return res.json({
      answer: result.text || "Javob bo‘sh qaytdi.",
      sources,
      searchEntryPoint: grounding?.searchEntryPoint?.renderedContent || null
    });
  } catch (error) {
    console.error("Gemini error:", error?.message || error);
    return res.status(500).json({ error: "AI hozir javob bera olmadi. Render loglarini tekshiring." });
  }
});

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.listen(PORT, () => console.log(`AI Agent server running on port ${PORT}`));
