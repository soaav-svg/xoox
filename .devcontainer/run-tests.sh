#!/usr/bin/env bash
# حزمةُ الاختباراتِ داخلَ حاويةِ التطوير (‏WL-794) — النصُّ نفسُه في Codespaces وفي وظيفةِ
# `devcontainer` في `ci.yml`. أيُّ رسوبٍ هنا يُسقِطُ الوظيفةَ، ووظيفةُ `quality-gate` تحتاجُها،
# فالرسوبُ في هذه البيئةِ مانعٌ للدمجِ كالرسوبِ في `validate`.
#
# ما يُشغَّلُ، بترتيبِ `validate` و`tpm-sim` في `ci.yml`:
#   1. جلبُ `origin/main` وكوميتاتِ المراجعةِ (‏OPS-1 وR6-A-10 يقرآنِها) — قبلَ الاختباراتِ قصداً، ثمّ `npm run build`.
#   2. جردُ /tmp ثمّ `npm test` بـ`XUUX_ED_SODIUM=required` ثمّ مقايسةُ /tmp (‏WL-219).
#   3. ‏`scripts/tpm-sim-ci.sh` — محاكي TPM على swtpm، ويسقطُ إن تُخطِّيَ اختبارٌ لغيابِ المحاكي.
#
# القاعدةُ: ‏`XUUX_LOCAL_DATABASE_URL` وحدَها (‏خدمةُ `postgres` المعزولةُ في compose، على `127.0.0.1:5432`
# لأنّ `app` يشاركُها مساحةَ الشبكة). لا تُستعمَلُ `DATABASE_URL` الموروثةُ من الجلسة: في Codespaces قد تكونُ
# سرَّ قاعدةِ التطويرِ المشتركة (‏Neon)، والحزمةُ تُجري عمليّاتٍ هدّامة.
#
# ‏`CI=true` قصداً: الحزمةُ في وضعِ CI **لا تتخطّى** ما تتخطّاه محلّيّاً (‏الخادمُ القديمُ في `min-server-wl662`،
# وحدُّ الواصفاتِ في `worker-isolation`)، فيكونُ الحكمُ هنا بصرامةِ `validate` لا أرخى منه.
#
# الجزءُ (‏الوسيطُ الأوّل، افتراضُه `all`):
#   ‏`all`       — كلُّ ما سبقَ بالترتيب (‏ما يُشغِّلُه المطوِّرُ في Codespaces).
#   ‏`suite:K/N` — الشريحةُ K من N من `test:suite` بـ`--test-shard` (‏تقسيمُ Node نفسِه لقائمةِ الملفّات)، مع جردِ /tmp؛
#                 والشريحةُ الأولى تحملُ `test:backup-restore` كذلك. الأمرُ يُقرأُ من `package.json` لا يُنسَخ، فلا يفترقان.
#   ‏`sim`       — ‏`scripts/tpm-sim-ci.sh` وحدَه، كوظيفةِ `tpm-sim`.
# سببُ التقسيم: الحزمةُ في `validate` تقاربُ 57 د، وفي الحاويةِ 50.5 د بلا المحاكي (‏مقيسٌ في WL-794)؛ وسقفُ الوظيفةِ 60 د
# (‏قرارُ المالكِ م10 = أ)، فوظيفةٌ واحدةٌ تبلغُ السقف. وفي CI ثلاثُ وظائفَ (‏`devcontainer-suite-1`/`-2`/`-sim`) لكلِّ جزءٍ وظيفة، وكلٌّ منها يُسقِطُ البوابة.
#
# المُخرَجات: ‏`${XUUX_DEVCONTAINER_OUT:-/tmp/xuux-devcontainer}/{tests.tap,sim.tap}`.
set -euo pipefail

part="${1:-all}"
shard=""
case "${part}" in
  all | sim) ;;
  suite:[1-9]/[1-9])
    shard="${part#suite:}"
    if [ "${shard%/*}" -gt "${shard#*/}" ]; then
      echo "::error::شريحةٌ خارجَ مداها: ${part}" >&2
      exit 64
    fi
    ;;
  *)
    echo "::error::جزءٌ غيرُ معروف: ${part} (‏all | suite:K/N | sim)" >&2
    exit 64
    ;;
esac

: "${XUUX_LOCAL_DATABASE_URL:?XUUX_LOCAL_DATABASE_URL غيرُ مضبوطة — شغِّلْ داخلَ حاويةِ التطوير (‏.devcontainer)}"
export DATABASE_URL="${XUUX_LOCAL_DATABASE_URL}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${root}"
# ‏XIR-017: الحكمُ بالمحلِّلِ الذي يستعملُه pg لا بنمطٍ نصّيّ (‏`assert-local-db.mjs`)، وتُمحى متغيّراتُ libpq التي
# ‏تغيّرُ الوجهةَ دونَ العنوان (‏`PGHOSTADDR` يغلبُ مضيفَ العنوانِ في libpq، فيصلُ `psql` إلى غيرِه).
unset PGHOST PGHOSTADDR PGPORT PGSERVICE PGSERVICEFILE PGOPTIONS PGTARGETSESSIONATTRS
node .devcontainer/assert-local-db.mjs
export CI=true

# مساحاتُ أسماءِ المستخدم: اختباراتُ العزلِ والعاملِ الحقيقيِّ عليها (‏`validate` يفتحُها بـ`scripts/isolation-ci.sh`).
# غيابُها يُسمّى هنا باسمِه قبلَ الحزمة، لا رسوباً مبهَماً بعدَ ساعة.
if ! unshare --user --map-root-user true 2>/dev/null; then
  echo "::error::مساحاتُ أسماءِ المستخدمِ ممنوعةٌ في الحاوية — يلزمُ \`security_opt: seccomp=unconfined\` (‏compose.devcontainer.yml) و\`kernel.apparmor_restrict_unprivileged_userns=0\` على المضيف" >&2
  exit 3
fi
# ‏والفحصُ الكاملُ نفسُه الذي يُجريه `probeIsolation` (‏src/execution/isolation.mjs): إن رُفضَ هنا تخطّت اختباراتُ
# ‏العزلِ «تخطّياً معلَناً» ومرّت الحزمةُ خضراءَ بعزلٍ أقلَّ من `validate` (‏CI ‏`53192443176`). فيُسقَطُ الجزءُ قبلَها.
if ! probe_err="$(unshare --map-root-user --net --mount --pid --fork --mount-proc -- true 2>&1)"; then
  echo "::error::العزلُ الكاملُ مرفوضٌ في الحاوية (‏${probe_err}) — يلزمُ \`security_opt\` في compose.devcontainer.yml: seccomp وsystempaths وapparmor" >&2
  exit 3
fi

out="${XUUX_DEVCONTAINER_OUT:-/tmp/xuux-devcontainer}"
rm -rf "${out}"
mkdir -p "${out}"

echo "::group::جلب origin/main وكوميتات المراجعة"
git fetch --no-tags origin main:refs/remotes/origin/main
npm run fetch:reviewed-commits
echo "::endgroup::"

# ‏`validate` يُشغِّلُ `npm run build` قبلَ الحزمة: `src/root-of-trust/*.mjs` مولَّدةٌ من `.mts` ومُستثناةٌ في
# ‏`.gitignore`، فبدونِها تسقطُ الاختباراتُ المستورِدةُ لها بـERR_MODULE_NOT_FOUND (‏CI ‏`53190325928`). يُبنى في كلِّ
# ‏تشغيلٍ لا في الإنشاءِ وحدَه، فلا تُختبَرُ في Codespaces مُخرَجاتٌ قديمةٌ بعدَ تعديلِ المصدر. فشلُ البناءِ يُسقِطُ النصّ.
echo "::group::npm run build (‏كما في validate)"
npm run build
echo "::endgroup::"

suite=0
hygiene=0
if [ "${part}" != sim ]; then
  ls -A /tmp | LC_ALL=C sort >"${out}/tmp-before.txt"
  if [ -z "${shard}" ]; then
    XUUX_ED_SODIUM=required npm test | tee "${out}/tests.tap" || suite=$?
  else
    cmd="$(node -p 'require("./package.json").scripts["test:suite"]')"
    case "${cmd}" in
      'node --test '*) ;;
      *)
        echo "::error::test:suite لا يبدأُ بـ«node --test» — لا تُحقَنُ الشريحة" >&2
        exit 65
        ;;
    esac
    # ‏`set +e` حولَ الأنبوب: بدونِه يُنهي `set -e` مع `pipefail` النصَّ عندَ الأنبوبِ الراسب، فلا يُلتقَطُ الحكمُ
    # ‏ولا تجري مقايسةُ /tmp (‏XIR-018). الحكمُ من `PIPESTATUS` صراحةً، والخروجُ في آخرِ النصّ.
    set +e
    {
      XUUX_ED_SODIUM=required bash -c "node --test --test-shard=${shard} ${cmd#node --test }" || suite=$?
      if [ "${shard%/*}" = 1 ]; then
        br=0
        XUUX_ED_SODIUM=required npm run -s test:backup-restore || br=$?
        [ "${suite}" -ne 0 ] || suite="${br}"
      fi
      exit "${suite}"
    } | tee "${out}/tests.tap"
    # ‏`{ … } | tee` تُجري الكتلةَ في قشرةٍ فرعيّة، فالحكمُ من `PIPESTATUS` لا من المتغيّر.
    suite="${PIPESTATUS[0]}"
    set -e
  fi
  grep -E '^# (tests|pass|fail|cancelled|skipped|todo)' "${out}/tests.tap" || true
  node scripts/ci-tmp-inventory.mjs --before "${out}/tmp-before.txt" --dir /tmp --settle-ms 3000 || hygiene=$?
fi

sim=0
if [ "${part}" = all ] || [ "${part}" = sim ]; then
  RUNNER_TEMP="${out}" bash scripts/tpm-sim-ci.sh || sim=$?
  if [ -f "${out}/xuux-sim-tap/sim.tap" ]; then cp "${out}/xuux-sim-tap/sim.tap" "${out}/sim.tap"; fi
fi

echo "part=${part} suite=${suite} tmp-hygiene=${hygiene} tpm-sim=${sim}"
[ "${suite}" -eq 0 ] && [ "${hygiene}" -eq 0 ] && [ "${sim}" -eq 0 ]
