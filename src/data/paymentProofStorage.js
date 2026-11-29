import { customerSupabase } from "../utils/customerSupabase";

export const PAYMENT_PROOF_BUCKET = "payment-proofs";
export const PAYMENT_PROOF_MAX_BYTES = 5 * 1024 * 1024;

const MIME_EXTENSIONS = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export async function uploadPaymentProof(file) {
  if (!file || typeof file.type !== "string") {
    throw new Error("Choose a payment-proof image before uploading.");
  }

  const extension = MIME_EXTENSIONS[file.type.toLowerCase()];
  if (!extension) {
    throw new Error("Payment proof must be a JPEG, PNG, or WebP image.");
  }
  if (!Number.isFinite(file.size) || file.size <= 0 || file.size > PAYMENT_PROOF_MAX_BYTES) {
    throw new Error("Payment proof must be smaller than 5 MB.");
  }

  const { data: userData, error: userError } = await customerSupabase.auth.getUser();
  if (userError || !userData.user?.id) {
    throw new Error("Your customer session could not be verified.");
  }
  if (typeof crypto?.randomUUID !== "function") {
    throw new Error("This browser cannot create a secure payment-proof filename.");
  }

  const path = `${userData.user.id}/${crypto.randomUUID()}.${extension}`;
  const { data, error } = await customerSupabase.storage
    .from(PAYMENT_PROOF_BUCKET)
    .upload(path, file, {
      cacheControl: "3600",
      contentType: file.type.toLowerCase(),
      upsert: false,
    });

  if (error) throw error;
  return data.path || path;
}
