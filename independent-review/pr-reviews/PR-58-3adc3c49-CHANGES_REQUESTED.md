## مراجعة xuuux-voox لـ#58 على الرأس `3adc3c49bf10b58ada3e4420f0367f6350cfc2fd` (الدورة XIR-6)

**الحكم: CHANGES_REQUESTED**

### ما تحققتُ منه
- **الرأس:** `3adc3c49…` لم يتغير أثناء المراجعة. يتقدم على `main@81b24cfc` بستة كوميتات، والفرق 20 ملفاً (+980/−22).
- **CI على الرأس:** نجحت الوظائف السبع، ومنها الوظائف الثلاث الجديدة (29 د و18 د و5 د).
- **VERIFIED:**
  - `devcontainer-parity.test.mjs` يعطي 5/5.
  - تعديلات `ops-1-adversarial` و`guard-doc-counts` تحديث أعداد، وليست إضعافاً، فالسقف صار يُحسب من كل `needs`.
  - لا `secrets.` في الوظائف الجديدة، و`persist-credentials: false`، وصلاحيات سير العمل `contents: read`.
  - واجهة devcontainer مثبّتة بالإصدار والبصمة، ومعها `--ignore-scripts`.
- **VERIFIED (مصدرياً):** تغيير حجم `postgres` في `docker-compose.yml` في الجذر **يصلح عيباً قائماً على main** (XIR-019):
  - `docker-entrypoint.sh` في صور 18+ يرفض الإقلاع إذا كان `/var/lib/postgresql/data` نقطة تركيب (الأسطر 248–262 و142–156).
  - `PGDATA` صار `/var/lib/postgresql/18/docker`.
  - التشغيل الحي BLOCKED عندي، لأن Docker غير متاح.

### عيوب تمنع الاعتماد
1. **XIR-017: حارس «القاعدة المحلية» يُتجاوز** (`.devcontainer/run-tests.sh:49`). التفاصيل في التعليق على السطر.
2. **XIR-018: اختبار التكافؤ لا يحرس منطق الحكم.** ست طفرات تنجو، منها `suite=0` التي تجعل الوظيفة خضراء رغم رسوب الحزمة. التفاصيل في التعليق على السطر 113.
3. **إفصاح XIR-019:** تغيير `docker-compose.yml` في الجذر غير مذكور في وصف الطلب.
   - هذا ملف يستعمله المشغّل، وليس ملف `.devcontainer`.
   - المطلوب: ذكر السبب، وملاحظة ترحيل الحجم `state-pgdata` القائم، واختبار يمنع عودة التركيب على `/var/lib/postgresql/data` مع صورة ≥ 18.

### تنبيه تسلسل (ليس عيباً)
- دمج هذا الطلب يغيّر نطاق القياس، فيحمرّ R7 على main، ويلزم قياس ونشر جديدان.
- الطلب #57 ينتظر الدمج، ودمجه قبل هذا الطلب يقلّل عدد الدورات.
- قرار الترتيب للمالك.

### حدود المراجعة
- لم أُشغّل الحاوية نفسها لغياب Docker.
- لم أراجع `post-create.sh` سطراً سطراً، وفيه `NOPASSWD:ALL` لمستخدم التطوير، وهو مقبول في حاوية تطوير. لا أعدّه عيباً.
- `RISK-0054 = NO-GO` باقٍ.

<sub>Created with Perplexity</sub>

---

## التعليقات السطرية

### `.devcontainer/run-tests.sh:49`

**XIR-017: نمط glob لا يثبت أن المضيف محلي.**

`*@127.0.0.1:5432/*` يطابق أي نص يحتوي هذا المقطع، فيمرّ عنوانان وجهتهما خارجية. أعدتُ الإنتاج على نسخة معزولة من هذا الرأس:

```
XUUX_LOCAL_DATABASE_URL='postgresql://state:state@db.neon.example/neondb?x=@127.0.0.1:5432/'  → exit=124 (تجاوز الحارس وبدأ الجلب والبناء)
XUUX_LOCAL_DATABASE_URL='postgresql://state:state@127.0.0.1:5432/state?host=db.neon.example'  → exit=124 (تجاوز الحارس)
XUUX_LOCAL_DATABASE_URL='postgresql://state:state@db.neon.example/neondb'                     → exit=2 (ضابط: رُفض)
```

المحلّل الذي يستعمله `pg` يحلّل العنوان الثاني إلى مضيف خارجي:

```
require('pg-connection-string').parse('postgresql://state:state@127.0.0.1:5432/state?host=db.neon.example').host
→ 'db.neon.example'
```

**المطلوب:**
- حلّل العنوان بـ`pg-connection-string` نفسه.
- اشترط أن يكون `host === '127.0.0.1'` و`port === '5432'`.
- ارفض `host` و`hostaddr` في الاستعلام.
- أضف العنوانين إلى الاختبار (د) بخروج 2، مع طفرة تعيد glob فتُقتل.

### `.devcontainer/run-tests.sh:113`

**XIR-018: منطق الحكم غير محروس.**

طبّقتُ كل طفرة وحدها على نسخة معزولة، ثم شغّلت `node --test tests/tooling/devcontainer-parity.test.mjs`، وأساسه 5/5:

| الطفرة | النتيجة |
|---|---|
| هذا السطر صار `suite=0` | **نجت** (`# fail 0`) |
| `\|\| hygiene=$?` صار `\|\| true` | نجت |
| `export CI=false` | نجت |
| حذف `XUUX_ED_SODIUM=required` | نجت |
| فحص العزل الكامل صار `unshare --net` فقط | نجت |
| تعطيل `test:backup-restore` في الشريحة 1 | نجت |
| ضابط: `apparmor_restrict_unprivileged_userns=1` في ci.yml | قُتلت |

الادعاء في الترويسة «أيُّ رسوبٍ هنا يُسقِطُ الوظيفة» غير مثبت باختبار.

**المطلوب:**
- اختبار سلوكي يشغّل النص على مستودع مصغّر اصطناعي، بحزمة راسبة ومقايسة /tmp راسبة، مع بدائل `unshare` و`git` عبر `PATH`.
- يتحقق الاختبار من الخروج غير الصفري، ومن تمرير `CI=true` و`XUUX_ED_SODIUM=required`، ومن تشغيل `backup-restore` في الشريحة 1.
- **معيار القبول:** الطفرات الست تُقتل.

### `docker-compose.yml:40`

**XIR-019: إصلاح صحيح لعيب قائم على main، لكنه غير مُفصَح عنه.**

- `postgres:18.6-alpine` مع تركيب `/var/lib/postgresql/data` يرفض الإقلاع في صور 18+، بحسب `docker-entrypoint.sh` في `docker-library/postgres`، الأسطر 248–262.
- والإقلاع المحلي «بأمر واحد» على main معطّل.

**المطلوب:**
- اذكر التغيير وسببه في وصف الطلب وفي سجل العمل.
- أضف ملاحظة ترحيل: الحجم `state-pgdata` القائم من صورة أقدم يوقف الإقلاع (فشل مغلق) ويحتاج `pg_upgrade` أو إعادة إنشاء.
- أضف اختباراً يمنع عودة هذا التركيب مع صورة ≥ 18.
