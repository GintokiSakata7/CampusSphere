import { apiRequest } from "./api.js";

/**
 * Upload a verified student resume PDF or passport photo (PNG/JPEG) through S3/R2
 * pre-signed upload intent and bind it to the student's CampusSphere profile.
 */
export async function uploadStudentAsset(params: {
  file: File;
  category: "resume" | "photo";
}): Promise<string> {
  const mimeType =
    params.category === "resume"
      ? "application/pdf"
      : params.file.type === "image/png"
        ? "image/png"
        : "image/jpeg";

  const intent = await apiRequest<{ data: { file: { id: string }; upload_url: string } }>(
    "/api/v1/files/upload-url",
    {
      method: "POST",
      body: JSON.stringify({
        category: params.category,
        filename: params.file.name,
        mime_type: mimeType,
        size_bytes: params.file.size,
      }),
    }
  );

  const putRes = await fetch(intent.data.upload_url, {
    method: "PUT",
    headers: { "Content-Type": mimeType },
    body: params.file,
  });
  if (!putRes.ok) {
    throw new Error(`Upload to object storage failed (${putRes.status}).`);
  }

  await apiRequest(`/api/v1/files/${intent.data.file.id}/confirm`, { method: "POST" });
  const bindPath = params.category === "resume" ? "/api/v1/students/me/primary-resume" : "/api/v1/students/me/photo";
  await apiRequest(bindPath, {
    method: "POST",
    body: JSON.stringify({ file_id: intent.data.file.id }),
  });

  return intent.data.file.id;
}

/**
 * Upload a drive-specific document/certificate/image answer for a custom "file" question
 * and return a portable CampusSphere reference ("file:<uuid>").
 */
export async function uploadStudentDriveAttachment(file: File): Promise<string> {
  const mimeType: "application/pdf" | "image/png" | "image/jpeg" =
    file.type === "application/pdf"
      ? "application/pdf"
      : file.type === "image/png"
        ? "image/png"
        : "image/jpeg";

  const intent = await apiRequest<{ data: { file: { id: string }; upload_url: string } }>(
    "/api/v1/files/upload-url",
    {
      method: "POST",
      body: JSON.stringify({
        category: "certificate",
        filename: file.name,
        mime_type: mimeType,
        size_bytes: file.size,
      }),
    }
  );

  const putRes = await fetch(intent.data.upload_url, {
    method: "PUT",
    headers: { "Content-Type": mimeType },
    body: file,
  });
  if (!putRes.ok) {
    throw new Error(`Upload to object storage failed (${putRes.status}).`);
  }

  await apiRequest(`/api/v1/files/${intent.data.file.id}/confirm`, { method: "POST" });
  return `file:${intent.data.file.id}`;
}

export async function openStudentAsset(fileId: string): Promise<void> {
  const res = await apiRequest<{ data: { download_url: string } }>(`/api/v1/files/${fileId}/download-url`);
  window.open(res.data.download_url, "_blank", "noopener,noreferrer");
}
