-- 07/12/2026: the messages of www.plazo.fr's contact form, kept and answered from Plateforme › Messages du site.
CREATE TABLE "contact_messages" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "reference" TEXT,
    "message" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'new',
    "repliedAt" TIMESTAMP(3),
    "handledAt" TIMESTAMP(3),
    CONSTRAINT "contact_messages_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "contact_messages_status" CHECK ("status" IN ('new', 'replied', 'handled')),
    CONSTRAINT "contact_messages_lengths" CHECK (char_length("name") <= 80 AND char_length("email") <= 254 AND char_length("message") <= 2000 AND ("reference" IS NULL OR char_length("reference") <= 20))
);

CREATE TABLE "contact_replies" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "sentById" TEXT,
    "sentByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "contact_replies_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "contact_replies_body" CHECK (char_length("body") BETWEEN 1 AND 5000)
);

CREATE INDEX "contact_messages_status_createdAt_idx" ON "contact_messages"("status", "createdAt");
CREATE INDEX "contact_messages_updatedAt_idx" ON "contact_messages"("updatedAt");
CREATE INDEX "contact_replies_messageId_createdAt_idx" ON "contact_replies"("messageId", "createdAt");

ALTER TABLE "contact_replies" ADD CONSTRAINT "contact_replies_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "contact_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
