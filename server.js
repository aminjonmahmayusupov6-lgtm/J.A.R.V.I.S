require("dotenv").config();
const express = require("express");
const helmet = require("helmet");
const path = require("path");
const { GoogleGenerativeAI } = require("@google/generative-ai");

const app = express();
const PORT = process.env.PORT || 3000;
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/health", (_req, res) => res.json({
  ok: true, name: "AI Agent", provider: "Gemini",
  configured: Boolean(process.env.GEMINI_API_KEY)
}));

app.post("/api/chat", async (req, res) => {
  try {
    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    if (!message) return res.status(400).json({ error: "Xabar yozing." });
    if (message.length > 12000) return res.status(400).json({ error: "Xabar juda uzun." });
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: "Gemini API kaliti serverga ulanmagan." });
    }
    const client = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    const model = client.getGenerativeModel({
      model: process.env.GEMINI_MODEL || "gemini-2.5-flash",
      systemInstruction: "Sen AI Agent nomli yordamchisan. Asosan o‘zbek tilida aniq, foydali va hurmat bilan javob ber. Savol boshqa tilda bo‘lsa, o‘sha tilda javob ber. Bilmagan narsangni to‘qib chiqarmagin."
    });
    const result = await model.generateContent(message);
    return res.json({ answer: result.response.text() });
  } catch (error) {
    console.error("Gemini error:", error?.message || error);
    return res.status(500).json({ error: "AI hozir javob bera olmadi. API sozlamalarini tekshiring." });
  }
});

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.listen(PORT, () => console.log(`AI Agent server running on port ${PORT}`));
