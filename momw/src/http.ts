export async function request(url: string, init: RequestInit = {}): Promise<Response> {
    const response = await fetch(url, {
        ...init,
        headers: { "User-Agent": "MOMW-Discord-Feed/1.0", ...init.headers },
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
    });

    if (!response.ok) {
        throw new Error(`${url} returned HTTP ${response.status}`);
    }

    return response;
}
