#!/usr/bin/env bash
# تهيئةُ حاويةِ التطويرِ بعدَ إنشائها (‏WL-794) — يُشغِّلُها Codespaces وواجهةُ devcontainer،
# وتُشغِّلُها وظيفةُ `devcontainer` في `ci.yml` بالنصِّ نفسِه، فلا نسختانِ تفترقان.
#
# الأدواتُ هي ما تحتاجُه الحزمةُ كما في `ci.yml`:
# - ‏swtpm وswtpm-tools وtpm2-tools: ‏`scripts/tpm-sim-ci.sh` واختباراتُ `tests/sim/` (‏`tpm2_nvincrement`…).
# - ‏python3: قناةُ إيقافِ المحاكي عبرَ pidfd (‏LIVE-47)، وPyNaCl مرجعُ Ed25519 (‏WL-666، `XUUX_ED_SODIUM`).
# - ‏postgresql-client-18 من PGDG: النسخُ الاحتياطيُّ والاستعادةُ (‏`pg_dump`/`pg_restore` المطابقانِ للخادم).
# - ‏PowerShell (‏`pwsh`) من مستودعِ Microsoft: اختباراتُ تأهيلِ Windows 11 ومراسمِ TPM في `tests/sim/` تُشغِّلُ
#   سكربتاتِ `.ps1` — وعدّاءُ GitHub فيه `pwsh`، فكانت عشرةٌ تُتخطّى هنا و`tpm-sim-ci.sh` يُسقِطُ التخطّي (‏مقيسٌ في WL-794).
# - ‏systemd (‏لـ`systemd-analyze` وحدَه، لا init): ‏`sovereign-reaper-process` يتحقّقُ من صياغةِ وحدةِ الحاصد.
# والتثبيتُ متساوي القوى: تشغيلُه مرّةً ثانيةً لا يُغيِّرُ شيئاً.
set -euo pipefail

# ‏sudo كعدّاءِ GitHub (‏`ALL=(ALL) NOPASSWD:ALL`): الصورةُ تمنحُ `node` الجذرَ وحدَه (‏`(root)`)، واختباراتُ
# العزلِ الحقيقيِّ (‏ISO-45 وISO-57 في `worker-isolation`) تُشغِّلُ الضابطَ بـ`sudo -n -u nobody` فكانت تسقطُ
# هنا وحدَها (‏مقيسٌ في WL-794). ‏`visudo -c` يفحصُ الملفَّ قبلَ تثبيتِه، فملفٌّ معطوبٌ لا يُقفِلُ sudo.
echo "::group::sudo — أيُّ مستخدمٍ هدفاً كما في عدّاء CI"
rule="$(mktemp)"
echo "$(id -un) ALL=(ALL:ALL) NOPASSWD:ALL" >"${rule}"
sudo visudo -cf "${rule}"
sudo install -m 0440 -o root -g root "${rule}" "/etc/sudoers.d/$(id -un)"
rm -f "${rule}"
sudo -n -u nobody true
echo "::endgroup::"

# حدُّ الواصفاتِ تحتَ sudo كعدّاءِ GitHub: ‏`ulimits` في compose يضعُ 65536 للحاوية، لكنّ `pam_limits` في sudo
# يُعيدُ الليّنَ إلى 1024 ما لم يُضبَط، وISO-57 يفتحُ الواصفَ 5000 تحتَ `sudo` (‏مقيسٌ في WL-794). و`*` لا يشملُ root.
echo "::group::حدّ الواصفات تحت sudo (pam_limits)"
limits="$(mktemp)"
printf '%s\n' '*    soft nofile 65536' '*    hard nofile 65536' 'root soft nofile 65536' 'root hard nofile 65536' >"${limits}"
sudo install -m 0644 -o root -g root "${limits}" /etc/security/limits.d/90-xuux-nofile.conf
rm -f "${limits}"
sudo -n bash -c '[ "$(ulimit -Sn)" -ge 65536 ]'
echo "::endgroup::"

# ‏WL-794: مرايا الحزمِ تردُّ أحياناً 429/5xx على عناوينِ عدّاءاتِ Actions المشتركة (‏`53189708777`:
# ‏packages.microsoft.com ‏429). إعادةُ المحاولةِ بمهلةٍ مُتزايدةٍ لا تُخفي فشلاً دائماً: بعدَ نفادِها يسقطُ النصّ.
fetch() { curl -fsSL --connect-timeout 15 --max-time 60 --retry 6 --retry-delay 10 --retry-max-time 300 "$@"; }
printf 'Acquire::Retries "5";\n' | sudo tee /etc/apt/apt.conf.d/80-xuux-retries >/dev/null

echo "::group::apt — swtpm وtpm2-tools وpython3"
sudo apt-get update -q
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends \
  swtpm swtpm-tools tpm2-tools python3 python3-pip ca-certificates curl gnupg systemd
command -v systemd-analyze
echo "::endgroup::"

echo "::group::PowerShell من مستودع Microsoft"
if command -v pwsh >/dev/null 2>&1; then
  echo "pwsh مثبَّتٌ مسبقاً"
else
  codename="$(. /etc/os-release && echo "${VERSION_CODENAME}")"
  version_id="$(. /etc/os-release && echo "${VERSION_ID}")"
  # المفتاحُ يُتحقَّقُ من بصمتِه المنشورةِ قبلَ أن يُوثَقَ به (‏لا `packages-microsoft-prod.deb` بلا تحقّق).
  ms_fpr=BC528686B50D79E339D3721CEB3E94ADBE1229CF
  asc="$(mktemp)"
  fetch -o "${asc}" https://packages.microsoft.com/keys/microsoft.asc
  got="$(gpg --show-keys --with-colons "${asc}" | awk -F: '/^fpr:/ {print $10; exit}')"
  if [ "${got}" != "${ms_fpr}" ]; then
    echo "::error::بصمةُ مفتاحِ Microsoft غيرُ المتوقَّعة (${got})" >&2
    exit 1
  fi
  gpgdir="$(mktemp -d)"
  gpg --homedir "${gpgdir}" --batch --dearmor -o "${gpgdir}/microsoft.gpg" "${asc}"
  sudo install -m 0644 "${gpgdir}/microsoft.gpg" /usr/share/keyrings/microsoft-prod.gpg
  rm -rf "${asc}" "${gpgdir}"
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/microsoft-prod.gpg] https://packages.microsoft.com/debian/${version_id}/prod ${codename} main" |
    sudo tee /etc/apt/sources.list.d/microsoft-prod.list >/dev/null
  sudo apt-get update -q \
    -o Dir::Etc::sourceparts="-" \
    -o Dir::Etc::sourcelist="/etc/apt/sources.list.d/microsoft-prod.list"
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends powershell
fi
pwsh -NoProfile -Command '$PSVersionTable.PSVersion.ToString()'
echo "::endgroup::"

echo "::group::postgresql-client-18 من PGDG"
if command -v pg_dump >/dev/null 2>&1 && pg_dump --version | grep -q ' 18\.'; then
  echo "postgresql-client-18 مثبَّتٌ مسبقاً"
else
  codename="$(. /etc/os-release && echo "${VERSION_CODENAME}")"
  sudo install -d /usr/share/postgresql-common/pgdg
  # التنزيلُ بلا sudo (‏لا أداةُ شبكةٍ بصلاحيةِ الجذر)، ثمّ التثبيتُ وحدَه بـ sudo.
  key="$(mktemp)"
  fetch -o "${key}" \
    https://www.postgresql.org/media/keys/ACCC4CF8.asc
  sudo install -m 0644 "${key}" /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc
  rm -f "${key}"
  echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt ${codename}-pgdg main" |
    sudo tee /etc/apt/sources.list.d/pgdg.list >/dev/null
  sudo apt-get update -q \
    -o Dir::Etc::sourceparts="-" \
    -o Dir::Etc::sourcelist="/etc/apt/sources.list.d/pgdg.list"
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends postgresql-client-18
fi
pg_dump --version
echo "::endgroup::"

echo "::group::PyNaCl"
python3 -m pip install --user --break-system-packages --disable-pip-version-check 'pynacl==1.6.2'
python3 -c 'import nacl.bindings; print("PyNaCl", nacl.__version__)'
echo "::endgroup::"

echo "::group::npm ci"
npm ci
echo "::endgroup::"
