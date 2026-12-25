// PROOF: files kept in localStorage
const K = "vaseo-fs:"; const miss = (p: any) => Object.assign(new Error(`ENOENT: ${p}`), { code: "ENOENT" }); const has = (p: string) => localStorage.getItem(K + p) !== null
export const existsSync = (p: any) => has(String(p)) || Object.keys(localStorage).some((k) => k.startsWith(K + p + "/"))
export const readFileSync = (p: any) => { const v = localStorage.getItem(K + p); if (v === null) throw miss(p); return v }
export const writeFileSync = (p: any, d: any) => localStorage.setItem(K + p, String(d))
export const appendFileSync = (p: any, d: any) => writeFileSync(p, (has(String(p)) ? readFileSync(p) : "") + d)
export const renameSync = (a: any, b: any) => { writeFileSync(b, readFileSync(a)); localStorage.removeItem(K + a) }
export const readdirSync = (d: any) => Object.keys(localStorage).filter((k) => k.startsWith(K + d + "/")).map((k) => k.slice((K + d + "/").length)).filter((n) => !n.includes("/"))
export const mkdirSync = () => {}; export const rmSync = (p: any) => localStorage.removeItem(K + p); export const statSync = (p: any) => { throw miss(p) }; export const realpathSync = (p: string) => p
export default { existsSync, readFileSync, writeFileSync, appendFileSync, renameSync, readdirSync, mkdirSync, rmSync, statSync, realpathSync }
