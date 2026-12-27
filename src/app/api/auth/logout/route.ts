/** Plain English: log out (clears the login cookie). */
import { loggedOutResponse } from "@/lib/session";

export async function POST() {
  return loggedOutResponse();
}
