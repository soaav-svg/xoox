# صورةُ حاويةِ التطوير (‏WL-794): الصورةُ المثبَّتةُ نفسُها وفوقَها `tini` وحدَه عمليّةً أولى.
# لماذا لا `init: true` في compose: Docker يُركِّبُ حينَها `docker-init` بربطٍ فوقَ `/usr/sbin/docker-init`،
# فيصيرُ في `/usr` تركيبٌ فرعيٌّ مقفلٌ داخلَ مساحةِ أسماءِ المستخدم، ومُنفِّذُ العزلِ (‏`src/execution/isolation.mjs`)
# يربطُ `/usr` ربطاً غيرَ تكراريٍّ فتسقطُ كلُّ مهمّةٍ معزولةٍ بـ`ISOLATION_COMMAND_FAILED` — وعلى العدّاءِ لا تركيبَ هناك
# (‏مقيسٌ في WL-794). و`tini` من الصورةِ ملفٌّ عاديٌّ لا تركيب، ويحصدُ اليتامى كما يحصدُهم systemd على العدّاء.
FROM mcr.microsoft.com/devcontainers/javascript-node:4.0.13-20-bookworm
RUN apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends tini \
  && rm -rf /var/lib/apt/lists/* \
  && /usr/bin/tini --version
