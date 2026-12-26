import { handleSubmission, submissionSalt, type SubmissionStore } from "@/lib/public-submission";
import { createPublicClient } from "@/lib/supabase/public";
import { createSecretClient, secretDerivedSalt } from "@/lib/supabase/secret";

export const dynamic = "force-dynamic";

// The one public write. The secret key is used only to call
// submit_public_submission. The claim check reads the public view with the
// publishable key, so it cannot tell a draft from an unknown id.
function openStore(): SubmissionStore | null {
  const reader = createPublicClient();
  let writer: ReturnType<typeof createSecretClient>;
  try {
    writer = createSecretClient();
  } catch {
    return null;
  }
  if (!reader) return null;
  return {
    salt: submissionSalt(process.env, () => secretDerivedSalt("public-submissions")),
    async claimIsPublic(claimId) {
      const { data, error } = await reader.from("map_claims").select("id").eq("id", claimId).limit(1);
      return error ? null : data.length > 0;
    },
    async submit(submission, ipHash) {
      const { data, error } = await writer.rpc("submit_public_submission", {
        p_kind: submission.kind,
        p_source_url: submission.sourceUrl,
        p_claim_id: submission.claimId,
        p_entity_hint: submission.entityHint,
        p_note: submission.note,
        p_page_path: submission.pagePath,
        p_ip_hash: ipHash,
      });
      const row = Array.isArray(data) ? data[0] : null;
      if (error || typeof row?.allowed !== "boolean") {
        // The code only. The message can quote the row.
        console.error("submissions: the write failed", error?.code ?? "no row");
        return null;
      }
      return { allowed: row.allowed, retryAfter: Number(row.retry_after) || 0 };
    },
  };
}

export async function POST(request: Request) {
  return handleSubmission(request, openStore);
}
