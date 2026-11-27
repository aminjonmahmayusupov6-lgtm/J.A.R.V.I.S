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
// Telegram long-polling bot. Set TELEGRAM_BOT_TOKEN in Render Environment.
const telegramToken = process.env.TELEGRAM_BOT_TOKEN;
const telegramHistory = new Map();
let telegramOffset = 0;
let telegramLoopStarted = false;

async function telegramRequest(method, payload = {}) {
  const response = await fetch("https://api.telegram.org/bot" + telegramToken + "/" + method, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30000)
  });
  const data = await response.json();
  if (!data.ok) throw new Error(data.description || "Telegram API error");
  return data.result;
}

async function generateAssistantReply(message, history = []) {
  if (!process.env.GEMINI_API_KEY) throw new Error("Gemini API kaliti ulanmagan.");
  const contents = history.slice(-16)
    .filter(item => item && ["user", "model"].includes(item.role) && typeof item.text === "string")
    .map(item => ({ role: item.role, parts: [{ text: item.text.slice(0, 12000) }] }));
  contents.push({ role: "user", parts: [{ text: message }] });
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const result = await ai.models.generateContent({
    model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
    contents,
    config: {
      systemInstruction: "Sen AI Agent nomli yordamchisan. Asosan o‘zbek tilida aniq, foydali va hurmat bilan javob ber. Suhbat tarixini hisobga ol. Kerak bo‘lsa Google Search orqali internetdan yangi ma’lumot qidir. Manbalarni ko‘rsat. Bilmagan narsangni to‘qib chiqarmagin.",
      tools: [{ googleSearch: {} }]
    }
  });
  return result.text || "Javob bo‘sh qaytdi.";
}

async function handleTelegramMessage(message) {
  if (!message?.chat?.id || typeof message.text !== "string") return;
  const chatId = message.chat.id;
  const text = message.text.trim();
  if (text.startsWith("/start")) {
    await telegramRequest("sendMessage", {
      chat_id: chatId,
      text: "Salom! Men AI Agentman 🤖\nMenga o‘zbekcha yoki istalgan tilda savol yozing. Internetdan ham qidirib beraman."
    });
    return;
  }
  if (text.startsWith("/clear")) {
    telegramHistory.delete(chatId);
    await telegramRequest("sendMessage", { chat_id: chatId, text: "Suhbat tarixi tozalandi." });
    return;
  }
  if (text.startsWith("/")) {
    await telegramRequest("sendMessage", { chat_id: chatId, text: "Buyruqlar: /start — boshlash, /clear — suhbatni tozalash." });
    return;
  }
  await telegramRequest("sendChatAction", { chat_id: chatId, action: "typing" });
  const history = telegramHistory.get(chatId) || [];
  try {
    const answer = await generateAssistantReply(text, history);
    history.push({ role: "user", text }, { role: "model", text: answer });
    telegramHistory.set(chatId, history.slice(-20));
    // Telegram text messages have a 4096-character limit.
    for (let i = 0; i < answer.length; i += 4000) {
      await telegramRequest("sendMessage", { chat_id: chatId, text: answer.slice(i, i + 4000) });
    }
  } catch (error) {
    console.error("Telegram/Gemini error:", error?.message || error);
    await telegramRequest("sendMessage", {
      chat_id: chatId,
      text: "Kechirasiz, hozir javob bera olmadim. Birozdan keyin qayta urinib ko‘ring."
    });
  }
}

async function telegramPollingLoop() {
  if (telegramLoopStarted || !telegramToken) return;
  telegramLoopStarted = true;
  console.log("Telegram bot polling started.");
  while (true) {
    try {
      const updates = await telegramRequest("getUpdates", {
        offset: telegramOffset,
        timeout: 25,
        allowed_updates: ["message"]
      });
      for (const update of updates) {
        telegramOffset = update.update_id + 1;
        try { await handleTelegramMessage(update.message); }
        catch (error) { console.error("Telegram message error:", error?.message || error); }
      }
    } catch (error) {
      console.error("Telegram polling error:", error?.message || error);
      await new Promise(resolve => setTimeout(resolve, 5000));
    }
  }
}

if (telegramToken) telegramPollingLoop();
else console.log("Telegram bot disabled: TELEGRAM_BOT_TOKEN is not set.");

app.listen(PORT, () => console.log(\`AI Agent server running on port \${PORT}\`));
