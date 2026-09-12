# ops/

## `backup-cert.pem` — certificato di cifratura dei backup D1

**Non è nel repo: va generato una volta e messo qui.** È pubblico (serve solo a
cifrare), quindi committarlo è corretto e voluto.

La chiave **privata** corrispondente non deve mai finire qui, né su GitHub, né
su Cloudflare: vive offline e nel password manager, come la chiave A del root.
Senza quella chiave i backup sono illeggibili — anche per noi. È il punto:
chi esegue il backup può scriverlo ma non rileggerlo.

Generazione e procedura completa: `RUNBOOK-backup-d1.md` (fuori dal repo,
accanto a `RUNBOOK-compromissione-chiavi.md`).

```bash
openssl req -x509 -newkey rsa:4096 -nodes -days 7300 \
  -keyout backup-key.pem -out backup-cert.pem \
  -subj "/CN=Flectos backup D1"
```

`backup-cert.pem` → qui. `backup-key.pem` → offline, e da nessun'altra parte.
