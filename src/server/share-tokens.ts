import "server-only";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { getDb } from "@/db/client";
import { shareTokens } from "@/db/schema";
import {
  generateShareToken,
  hashShareToken,
  openShareToken,
  sealShareToken,
} from "@/lib/share-secret";
import { logWarn } from "@/server/log";

export type ShareKind = "profile" | "directory";

export type ShareTokenRow = {
  id: string;
  createdAt: Date;
  tokenHash: string;
};

/** A stored link with the date it was issued, for screens that show both. */
export type RevealedShareToken = {
  token: string;
  createdAt: Date;
};

/**
 * Mints a link and returns the secret exactly once, to the caller that is about to show it to the
 * admin. What the database keeps is the one-way hash plus the sealed copy, so a table read never
 * yields a working URL.
 */
export async function createShareToken(kind: ShareKind): Promise<{ id: string; token: string; createdAt: Date }> {
  const token = generateShareToken();
  const sealed = sealShareToken(token);

  const [row] = await getDb()
    .insert(shareTokens)
    .values({
      kind,
      tokenHash: hashShareToken(token),
      tokenCiphertext: sealed.ciphertext,
      tokenIv: sealed.iv,
      tokenTag: sealed.tag,
    })
    .returning({ id: shareTokens.id, createdAt: shareTokens.createdAt });

  return { id: row.id, token, createdAt: row.createdAt };
}

/**
 * Marks a link dead. The entity's own pointer is what actually decides whether a URL resolves, so
 * this is history and defence in depth rather than the switch itself — both are written so an old
 * row can never be re-attached by hand and start working again.
 */
export async function retireShareToken(tokenId: string | null): Promise<void> {
  if (!tokenId) return;

  await getDb()
    .update(shareTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(shareTokens.id, tokenId), isNull(shareTokens.revokedAt)));
}

/** The live row a presented secret matches, or null. Only ever called with a hash. */
export async function findLiveShareToken(
  kind: ShareKind,
  token: string,
): Promise<ShareTokenRow | null> {
  const [row] = await getDb()
    .select({ id: shareTokens.id, createdAt: shareTokens.createdAt, tokenHash: shareTokens.tokenHash })
    .from(shareTokens)
    .where(
      and(
        eq(shareTokens.kind, kind),
        eq(shareTokens.tokenHash, hashShareToken(token)),
        isNull(shareTokens.revokedAt),
      ),
    )
    .limit(1);

  return row ?? null;
}

/**
 * Unseals a batch of links in one read, for surfaces that show many of them at once — the directory
 * page would otherwise cost one query per card. Ids that no longer exist or no longer open are
 * simply absent from the map, so the caller renders them as "no link" rather than a broken URL.
 */
export async function revealShareTokens(
  tokenIds: (string | null)[],
): Promise<Map<string, RevealedShareToken>> {
  const ids = [...new Set(tokenIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return new Map();

  const rows = await getDb()
    .select({
      id: shareTokens.id,
      createdAt: shareTokens.createdAt,
      tokenCiphertext: shareTokens.tokenCiphertext,
      tokenIv: shareTokens.tokenIv,
      tokenTag: shareTokens.tokenTag,
    })
    .from(shareTokens)
    .where(inArray(shareTokens.id, ids));

  const opened = new Map<string, RevealedShareToken>();
  for (const row of rows) {
    try {
      opened.set(row.id, {
        token: openShareToken({
          ciphertext: row.tokenCiphertext,
          iv: row.tokenIv,
          tag: row.tokenTag,
        }),
        createdAt: row.createdAt,
      });
    } catch {
      // Sealing key changed, or the row was hand-edited: nothing to show for it. Worth a log line,
      // because the remedy is a fresh link and an admin staring at an empty panel will not know that.
      logWarn("share.token_unreadable", { link_id: row.id });
    }
  }

  return opened;
}

/**
 * Unseals a stored link so the admin can copy it again without minting a second one. `null` means
 * the sealing key no longer opens the row — the UI then offers regeneration, which is the honest
 * answer, instead of showing a broken URL.
 */
export async function revealShareToken(tokenId: string | null): Promise<string | null> {
  if (!tokenId) return null;
  return (await revealShareTokens([tokenId])).get(tokenId)?.token ?? null;
}
