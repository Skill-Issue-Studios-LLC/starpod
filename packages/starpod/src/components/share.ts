/** Whether this browser can open the system's own share sheet. */
export const canShare = () =>
  typeof navigator !== 'undefined' && typeof navigator.share === 'function';

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Refused, or a page not served over HTTPS, which has no clipboard.
    return false;
  }
}

/** Open the share sheet. False when it could not be; closing it is an answer. */
export async function openShareSheet(data: ShareData): Promise<boolean> {
  try {
    await navigator.share(data);
    return true;
  } catch (error) {
    return (error as Error).name === 'AbortError';
  }
}
