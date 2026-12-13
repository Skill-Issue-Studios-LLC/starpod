// Publish and the preview button build the draft the settings page saved and
// sends, not whatever the show holds when the request lands: another save
// can arrive between the two, and the page records what it sent as built.
import { problem } from '../../../../server/http';
import type { Show, ShowSettings, Target } from '../../../../server/model';
import { deploy } from '../../../../server/publish';

/** Deploys `settings` for the show and answers with the building deployment, or why it could not start. */
export async function buildSettings(show: Show, target: Target, settings: ShowSettings) {
  try {
    return Response.json(await deploy(show, target, settings), { status: 202 });
  } catch (error) {
    // Starpod's config check. The settings page names these fields before
    // Publish is pressed, so this is the backstop for one it missed.
    if (error instanceof Error && error.message.startsWith('[starpod]')) {
      return problem(error.message.replace(/\n\nSee .*$/s, ''), 422);
    }
    throw error;
  }
}
