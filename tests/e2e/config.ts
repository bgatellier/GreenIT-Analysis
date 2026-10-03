export const host = '127.0.0.1';
export const port = Number(process.env.E2E_PORT ?? 8080);
export const baseURL = `http://${host}:${port}`;
export const testPagePath = '/test_page.html';
