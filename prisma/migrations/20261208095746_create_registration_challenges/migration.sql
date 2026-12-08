-- CreateEnum
CREATE TYPE "ChallengeMethod" AS ENUM ('otp', 'magic_link');

-- CreateTable
CREATE TABLE "registration_challenges" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "method" "ChallengeMethod" NOT NULL,
    "secret_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "last_sent_at" TIMESTAMPTZ NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "consumed_at" TIMESTAMPTZ,

    CONSTRAINT "registration_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "registration_challenges_user_id_key" ON "registration_challenges"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "registration_challenges_secret_hash_key" ON "registration_challenges"("secret_hash");

-- AddForeignKey
ALTER TABLE "registration_challenges" ADD CONSTRAINT "registration_challenges_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
