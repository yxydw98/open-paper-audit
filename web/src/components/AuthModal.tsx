import { useState } from "react";
import { api, type AccountState } from "../api";
import { t, type Lang } from "../i18n";

interface Props {
  lang: Lang;
  account: AccountState | null;
  onClose: () => void;
  onAuthenticated: () => void;
}

type AuthTab = "device" | "gist" | "zhihu" | "cli" | "dev";

export function AuthModal({ lang, account, onClose, onAuthenticated }: Props) {
  const methods = account?.methods ?? { github_device: false, github_gist: true, zhihu_oauth: false, dev_login: false };
  const [tab, setTab] = useState<AuthTab>(methods.github_device ? "device" : "gist");
  const [handle, setHandle] = useState("");
  const [gistUrl, setGistUrl] = useState("");
  const [challenge, setChallenge] = useState<{ challenge_id: string; filename: string; proof_text: string } | null>(null);
  const [device, setDevice] = useState<{ ticket: string; user_code: string; verification_uri: string } | null>(null);
  const [devName, setDevName] = useState("Local Auditor");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const handleDeviceStart = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await api.deviceStart(handle);
      setDevice(res);
      setMsg({ kind: "ok", text: lang === "zh" ? "请在 GitHub 页面输入上方代码完成授权，然后点击确认状态。" : "Enter the code above on GitHub, then click Poll Status." });
    } catch (err) {
      setMsg({ kind: "error", text: String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleDevicePoll = async () => {
    if (!device) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await api.devicePoll(device.ticket);
      if (res.state === "authorized") {
        onAuthenticated();
        onClose();
      } else {
        setMsg({ kind: "ok", text: lang === "zh" ? "仍在等待 GitHub 授权…" : "Still waiting for GitHub authorization…" });
      }
    } catch (err) {
      setMsg({ kind: "error", text: String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleGistChallenge = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await api.gistChallenge(handle, "contributor_auth");
      setChallenge(res);
    } catch (err) {
      setMsg({ kind: "error", text: String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleGistVerify = async () => {
    if (!challenge) return;
    setBusy(true);
    setMsg(null);
    try {
      await api.gistVerify(challenge.challenge_id, gistUrl);
      onAuthenticated();
      onClose();
    } catch (err) {
      setMsg({ kind: "error", text: String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleDevLogin = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await api.devLogin(handle || "demo-auditor", devName || "Demo Auditor");
      onAuthenticated();
      onClose();
    } catch (err) {
      setMsg({ kind: "error", text: String(err) });
    } finally {
      setBusy(false);
    }
  };

  const cliSnippet = `python3 cli/audit_cli.py --site https://openaudit.tech auth --method gist --handle ${handle || "your-github-handle"}`;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
          <div>
            <h2 style={{ fontFamily: "var(--serif)", fontWeight: 600, fontOpticalSizing: "auto", margin: "0 0 4px", fontSize: 20 }}>{t("authTitle", lang)}</h2>
            <p className="paper-meta" style={{ margin: "0 0 12px" }}>{t("authSubtitle", lang)}</p>
          </div>
          <button className="btn btn-sm" onClick={onClose}>×</button>
        </div>

        <div className="tabs">
          <button className={`tab ${tab === "device" ? "active" : ""}`} onClick={() => setTab("device")}>GitHub Device</button>
          <button className={`tab ${tab === "gist" ? "active" : ""}`} onClick={() => setTab("gist")}>GitHub Gist</button>
          <button className={`tab ${tab === "zhihu" ? "active" : ""}`} onClick={() => setTab("zhihu")}>{lang === "zh" ? "知乎 OAuth" : "Zhihu OAuth"}</button>
          <button className={`tab ${tab === "cli" ? "active" : ""}`} onClick={() => setTab("cli")}>CLI</button>
          {methods.dev_login ? (
            <button className={`tab ${tab === "dev" ? "active" : ""}`} onClick={() => setTab("dev")}>{lang === "zh" ? "本地演示" : "Dev Demo"}</button>
          ) : null}
        </div>

        {msg ? <div className={`notice ${msg.kind}`}>{msg.text}</div> : null}

        {tab === "device" ? (
          <div>
            {!methods.github_device ? (
              <div className="notice">{lang === "zh" ? "当前实例尚未配置 GITHUB_CLIENT_ID。请使用无需密钥的 GitHub Gist 身份签名登录。" : "GITHUB_CLIENT_ID is not configured on this instance. Use GitHub Gist Proof below (zero OAuth secret required)."}</div>
            ) : null}
            <div className="field">
              <label>GitHub Handle</label>
              <input value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="octocat" />
            </div>
            {!device ? (
              <button className="btn btn-primary" disabled={busy || !methods.github_device || !handle} onClick={handleDeviceStart}>
                {lang === "zh" ? "获取设备授权码" : "Get Device Code"}
              </button>
            ) : (
              <div>
                <div className="code-box" style={{ marginBottom: 10 }}>
                  <span>{device.user_code}</span>
                  <a href={device.verification_uri} target="_blank" rel="noreferrer" style={{ color: "#93c5fd" }}>{device.verification_uri}</a>
                </div>
                <button className="btn btn-primary" disabled={busy} onClick={handleDevicePoll}>
                  {lang === "zh" ? "我已授权，检查状态" : "Poll Authorization Status"}
                </button>
              </div>
            )}
          </div>
        ) : null}

        {tab === "gist" ? (
          <div>
            <p className="paper-meta" style={{ marginTop: 0 }}>
              {lang === "zh"
                ? "与 Goldbach.tech github_identity.py 完全一致：无需 OAuth 密钥，发布一个包含一次性挑战文本的公开 Gist 即可验证 GitHub 身份并签发 90 天通行证。"
                : "Exact parity with Goldbach.tech github_identity.py: publish a one-time challenge gist to prove GitHub ownership and receive a 90-day contributor pass."}
            </p>
            <div className="field">
              <label>GitHub Handle</label>
              <input value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="octocat" />
            </div>
            {!challenge ? (
              <button className="btn btn-primary" disabled={busy || !handle} onClick={handleGistChallenge}>
                {lang === "zh" ? "生成一次性签名挑战" : "Generate Challenge"}
              </button>
            ) : (
              <div>
                <div className="paper-meta" style={{ marginBottom: 4 }}>
                  {lang === "zh" ? "文件名：" : "Filename: "}
                  <strong className="mono">{challenge.filename}</strong>
                </div>
                <div className="code-box" style={{ marginBottom: 10, wordBreak: "break-all" }}>
                  <span>{challenge.proof_text}</span>
                </div>
                <div className="field">
                  <label>Gist URL / ID</label>
                  <input value={gistUrl} onChange={(e) => setGistUrl(e.target.value)} placeholder="https://gist.github.com/..." />
                </div>
                <button className="btn btn-primary" disabled={busy || !gistUrl} onClick={handleGistVerify}>
                  {lang === "zh" ? "校验 Gist 并登录" : "Verify Gist & Sign in"}
                </button>
              </div>
            )}
          </div>
        ) : null}

        {tab === "zhihu" ? (
          <div>
            <p className="paper-meta" style={{ marginTop: 0 }}>
              {lang === "zh"
                ? "支持知乎 OAuth 2.0 登录（启用 Referrer-Policy: no-referrer 与 CSRF 校验），登录后可绑定 GitHub 账号。"
                : "Zhihu OAuth 2.0 sign-in (with Referrer-Policy: no-referrer & CSRF state validation), with optional GitHub Gist account linking."}
            </p>
            {methods.zhihu_oauth ? (
              <a className="btn btn-primary" href="/api/auth/zhihu/login">
                {lang === "zh" ? "前往知乎授权登录" : "Continue with Zhihu"}
              </a>
            ) : (
              <div className="notice">{lang === "zh" ? "当前实例尚未配置 ZHIHU_CLIENT_ID / ZHIHU_CLIENT_SECRET。" : "ZHIHU_CLIENT_ID / ZHIHU_CLIENT_SECRET are not configured on this instance."}</div>
            )}
          </div>
        ) : null}

        {tab === "cli" ? (
          <div>
            <p className="paper-meta" style={{ marginTop: 0 }}>
              {lang === "zh"
                ? "与 goldbach-proofs-cli 同构的零依赖 Python CLI，通行证保存在 ~/.open-paper-audit/auth.json（0600 权限）。"
                : "Zero-dependency Python CLI mirroring goldbach-proofs-cli. Stores your 90-day pass in ~/.open-paper-audit/auth.json (0600)."}
            </p>
            <div className="code-box" style={{ marginBottom: 8 }}>
              <span>{cliSnippet}</span>
            </div>
            <div className="code-box">
              <span>python3 cli/audit_cli.py --site https://openaudit.tech submit --doi 10.1038/xxxxx --source pubpeer</span>
            </div>
          </div>
        ) : null}

        {tab === "dev" && methods.dev_login ? (
          <div>
            <div className="notice">
              {lang === "zh" ? "仅限本地开发演示（ALLOW_DEV_LOGIN=1），生产环境会自动禁用此入口。" : "Local development demo only (ALLOW_DEV_LOGIN=1). Disabled automatically in production."}
            </div>
            <div className="field">
              <label>{lang === "zh" ? "演示用户名" : "Demo Handle"}</label>
              <input value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="demo-auditor" />
            </div>
            <div className="field">
              <label>{lang === "zh" ? "显示名称" : "Display Name"}</label>
              <input value={devName} onChange={(e) => setDevName(e.target.value)} />
            </div>
            <button className="btn btn-primary" disabled={busy} onClick={handleDevLogin}>
              {lang === "zh" ? "使用本地演示账号登录" : "Sign in as Demo Contributor"}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
