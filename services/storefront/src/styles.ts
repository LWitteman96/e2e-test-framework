export const styles = `
* { box-sizing: border-box; margin: 0; }
body { background: #f5f6f4; color: #1f2a26; font: 16px/1.5 system-ui, sans-serif; }
header { background: #1f4d3f; padding: 16px 24px; }
header a { color: #fff; font-size: 18px; font-weight: 600; text-decoration: none; }
main { max-width: 960px; margin: 0 auto; padding: 32px 24px; }
h1 { font-size: 28px; line-height: 1.2; margin-bottom: 24px; }
h2 { font-size: 18px; }
a { color: #1f4d3f; }
.card { background: #fff; border: 1px solid #dde2de; border-radius: 8px; padding: 20px; }

.products { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 20px; }
.products .card { display: flex; flex-direction: column; gap: 8px; }
.description { color: #5a6761; flex: 1; }
.facts { display: flex; justify-content: space-between; align-items: baseline; }
.price { font-size: 20px; font-weight: 600; }
.stock { color: #23704f; font-size: 14px; }
.stock.sold-out { color: #a63a2b; }
button { width: 100%; padding: 10px; border: 0; border-radius: 6px; background: #1f4d3f; color: #fff; font: inherit; font-weight: 600; cursor: pointer; }
button:hover { background: #163a2f; }
button:disabled { background: #e3e7e4; color: #6b7671; cursor: not-allowed; }

dl { display: grid; grid-template-columns: max-content 1fr; gap: 12px 32px; max-width: 560px; margin-bottom: 24px; }
dt { color: #5a6761; }
dd { overflow-wrap: anywhere; }
.id { font-family: ui-monospace, monospace; font-size: 14px; line-height: 24px; }
.status { display: inline-block; padding: 0 12px; border-radius: 999px; font-size: 14px; font-weight: 600; line-height: 24px; }
.pending { background: #fbeecb; color: #7a5200; }
.confirmed { background: #d8efe2; color: #1b5e41; }
.rejected { background: #f8deda; color: #8f2c1f; }
`;
