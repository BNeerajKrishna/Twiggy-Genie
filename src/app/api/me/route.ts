/** Plain English: read (GET) or edit (PATCH) the signed-in user's profile. */
import { errorResponse, json, parseBody, requireUser } from "@/lib/http";
import { profilePatchSchema, publicProfile, updateProfile } from "@/lib/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const user = await requireUser(req);
    return json({ profile: publicProfile(user) });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const user = await requireUser(req);
    const patch = await parseBody(req, profilePatchSchema);
    const updated = await updateProfile(user.id, patch);
    return json({ profile: publicProfile(updated) });
  } catch (err) {
    return errorResponse(err);
  }
}
