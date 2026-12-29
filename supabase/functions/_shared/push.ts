// Expo push notifications.

export async function sendPush(token: string | null, title: string, body: string, data: Record<string, unknown> = {}): Promise<boolean> {
  if (!token) return false;
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json" };
  const access = Deno.env.get("EXPO_ACCESS_TOKEN");
  if (access) headers.Authorization = `Bearer ${access}`;
  const res = await fetch("https://exp.host/--/api/v2/push/send", {
    method: "POST",
    headers,
    body: JSON.stringify({ to: token, title, body, data, sound: "default" }),
  });
  if (!res.ok) {
    console.error("push failed", res.status, await res.text());
    return false;
  }
  return true;
}
