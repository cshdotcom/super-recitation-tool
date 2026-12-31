-- CreateTable
CREATE TABLE "Card" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "keywords" TEXT NOT NULL DEFAULT '[]',
    "strokes" TEXT NOT NULL DEFAULT '[]',
    "plan" TEXT NOT NULL DEFAULT '',
    "mindmaps" TEXT NOT NULL DEFAULT '[]',
    "blocks" TEXT NOT NULL DEFAULT '[]',
    "categoryId" TEXT NOT NULL DEFAULT '',
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "ord" INTEGER NOT NULL DEFAULT 0,
    "deletedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "nextReviewAt" DATETIME,
    "ease" REAL NOT NULL DEFAULT 2.5,
    "interval" INTEGER NOT NULL DEFAULT 0,
    "reviewCount" INTEGER NOT NULL DEFAULT 0,
    "lastReviewedAt" DATETIME,
    "algoType" TEXT,
    "algoConfig" TEXT NOT NULL DEFAULT '{}',
    "algoEnabled" TEXT NOT NULL DEFAULT '[]',
    "srsState" TEXT NOT NULL DEFAULT '{}',
    "activePlanId" TEXT
);

-- CreateTable
CREATE TABLE "ReviewPlanItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "cardId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "scheduledDay" INTEGER NOT NULL,
    "scheduledAt" DATETIME NOT NULL,
    "completedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "Project" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "ord" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Settings" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "clozeStyle" TEXT NOT NULL DEFAULT 'circle',
    "showAnswers" BOOLEAN NOT NULL DEFAULT false,
    "tools" TEXT NOT NULL DEFAULT '',
    "fontSize" INTEGER NOT NULL DEFAULT 18,
    "pageMode" TEXT NOT NULL DEFAULT 'scroll',
    "theme" TEXT NOT NULL DEFAULT 'system',
    "voicePrefs" TEXT NOT NULL DEFAULT '{}',
    "aiProvider" TEXT NOT NULL DEFAULT 'zai',
    "aiBaseURL" TEXT,
    "aiApiKey" TEXT,
    "aiModel" TEXT,
    "ttsProvider" TEXT NOT NULL DEFAULT 'zai',
    "ttsBaseURL" TEXT,
    "ttsApiKey" TEXT,
    "ttsModel" TEXT,
    "ttsVoice" TEXT,
    "ttsVoiceLabel" TEXT,
    "ttsVoiceURI" TEXT,
    "ttsSpeed" REAL,
    "ttsChunkMax" INTEGER NOT NULL DEFAULT 900,
    "asrProvider" TEXT NOT NULL DEFAULT 'zai',
    "asrBaseURL" TEXT,
    "asrApiKey" TEXT,
    "asrModel" TEXT,
    "quizAutoRemove" INTEGER NOT NULL DEFAULT 2,
    "aiAutoCloze" BOOLEAN NOT NULL DEFAULT false,
    "aiAutoHighlight" BOOLEAN NOT NULL DEFAULT true,
    "aiAutoMedia" BOOLEAN NOT NULL DEFAULT true,
    "aiAutoFormat" BOOLEAN NOT NULL DEFAULT false,
    "quizAutoPaper" BOOLEAN NOT NULL DEFAULT true,
    "aiSystemPrompt" TEXT NOT NULL DEFAULT '',
    "aiRules" TEXT NOT NULL DEFAULT '',
    "aiSelfThinking" BOOLEAN NOT NULL DEFAULT false,
    "aiTemperature" REAL,
    "aiMaxTokens" INTEGER,
    "pdfEngine" TEXT NOT NULL DEFAULT 'auto',
    "globalAlgorithm" TEXT NOT NULL DEFAULT 'fsrs',
    "globalAlgConfig" TEXT NOT NULL DEFAULT '{}',
    "globalAlgEnabled" TEXT NOT NULL DEFAULT '["fsrs"]'
);

-- CreateTable
CREATE TABLE "Account" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "username" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "avatar" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Session" (
    "token" TEXT NOT NULL PRIMARY KEY,
    "accountId" TEXT NOT NULL,
    "expiresAt" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "Share" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "token" TEXT NOT NULL,
    "cardId" TEXT NOT NULL DEFAULT '',
    "kind" TEXT NOT NULL DEFAULT 'card',
    "refId" TEXT NOT NULL DEFAULT '',
    "title" TEXT NOT NULL DEFAULT '',
    "expiresAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "PlayItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "cardId" TEXT NOT NULL,
    "cardTitle" TEXT NOT NULL DEFAULT '',
    "label" TEXT NOT NULL DEFAULT '',
    "startText" TEXT NOT NULL DEFAULT '',
    "endText" TEXT NOT NULL DEFAULT '',
    "ord" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "Paper" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "cardId" TEXT NOT NULL,
    "cardTitle" TEXT NOT NULL DEFAULT '',
    "title" TEXT NOT NULL DEFAULT '',
    "items" TEXT NOT NULL DEFAULT '[]',
    "source" TEXT NOT NULL DEFAULT 'ai',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Conversation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL DEFAULT '新对话',
    "type" TEXT NOT NULL DEFAULT 'chat',
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "cardId" TEXT NOT NULL DEFAULT '',
    "ord" INTEGER NOT NULL DEFAULT 0,
    "isMain" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "ChatMessage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "conversationId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "images" TEXT NOT NULL DEFAULT '[]',
    "quote" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "QuizItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "cardId" TEXT NOT NULL,
    "cardTitle" TEXT NOT NULL DEFAULT '',
    "type" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "options" TEXT NOT NULL DEFAULT '[]',
    "wrongCount" INTEGER NOT NULL DEFAULT 0,
    "rightCount" INTEGER NOT NULL DEFAULT 0,
    "rightStreak" INTEGER NOT NULL DEFAULT 0,
    "favorite" BOOLEAN NOT NULL DEFAULT false,
    "removed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "FocusContent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "minutes" INTEGER NOT NULL DEFAULT 25,
    "bg" TEXT NOT NULL DEFAULT '',
    "ord" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "FocusLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "contentId" TEXT,
    "name" TEXT NOT NULL DEFAULT '',
    "seconds" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "ReviewPlan" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "days" TEXT NOT NULL DEFAULT '[]',
    "builtIn" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "ReviewLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "cardId" TEXT NOT NULL,
    "cardTitle" TEXT NOT NULL DEFAULT '',
    "action" TEXT NOT NULL,
    "durationSec" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "ChatLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "cardId" TEXT NOT NULL DEFAULT '',
    "mode" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "images" TEXT NOT NULL DEFAULT '[]',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "ReciteLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "cardId" TEXT NOT NULL,
    "cardTitle" TEXT NOT NULL DEFAULT '',
    "score" INTEGER NOT NULL DEFAULT 0,
    "text" TEXT NOT NULL DEFAULT '',
    "missed" TEXT NOT NULL DEFAULT '[]',
    "matched" TEXT NOT NULL DEFAULT '[]',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "AppState" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "value" TEXT NOT NULL DEFAULT '',
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Upload" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "mime" TEXT NOT NULL DEFAULT 'image/jpeg',
    "data" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "AlgorithmTemplate" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'fsrs',
    "config" TEXT NOT NULL DEFAULT '{}',
    "description" TEXT NOT NULL DEFAULT '',
    "builtIn" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "FormatHistory" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "cardId" TEXT NOT NULL DEFAULT '',
    "cardTitle" TEXT NOT NULL DEFAULT '',
    "blockIndex" INTEGER NOT NULL DEFAULT -1,
    "before" TEXT NOT NULL,
    "after" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'ai',
    "prompt" TEXT NOT NULL DEFAULT '',
    "changes" TEXT NOT NULL DEFAULT '[]',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "TtsCache" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "cardId" TEXT NOT NULL DEFAULT '',
    "cardTitle" TEXT NOT NULL DEFAULT '',
    "text" TEXT NOT NULL,
    "textHash" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'zai',
    "voice" TEXT NOT NULL DEFAULT '',
    "speed" REAL NOT NULL DEFAULT 1,
    "mime" TEXT NOT NULL DEFAULT 'audio/wav',
    "data" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL DEFAULT 0,
    "hits" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "ChatFavorite" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "conversationId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "conversationTitle" TEXT NOT NULL DEFAULT '',
    "role" TEXT NOT NULL DEFAULT 'assistant',
    "content" TEXT NOT NULL,
    "segment" TEXT NOT NULL DEFAULT '',
    "category" TEXT NOT NULL DEFAULT '默认',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE UNIQUE INDEX "Account_username_key" ON "Account"("username");

-- CreateIndex
CREATE UNIQUE INDEX "Share_token_key" ON "Share"("token");

-- CreateIndex
CREATE UNIQUE INDEX "TtsCache_textHash_key" ON "TtsCache"("textHash");

-- CreateIndex
CREATE INDEX "ChatFavorite_conversationId_idx" ON "ChatFavorite"("conversationId");

-- CreateIndex
CREATE INDEX "ChatFavorite_messageId_idx" ON "ChatFavorite"("messageId");

-- CreateIndex
CREATE INDEX "ChatFavorite_category_idx" ON "ChatFavorite"("category");

