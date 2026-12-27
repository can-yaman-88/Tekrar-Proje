const MARK = '# tekrar-yedek';
const quoted = (value) => `'${String(value).replace(/'/g, `'\\''`).replace(/%/g, '\\%')}'`;

/** The crontab with Tekrar's one line set, or taken out when `job` is null; every other line as it was. */
export function cronLines(current, job) {
  const others = current.split('\n').filter((line) => !line.endsWith(MARK));
  while (others.length > 0 && others.at(-1) === '') others.pop();
  if (job) {
    const command = `${quoted(job.node)} scripts/yedek/al.mjs --klasor ${quoted(job.root)}`;
    others.push(
      `${job.minute} ${job.hour} * * * cd ${quoted(job.repo)} && PATH=${quoted(job.path)} ${command} >> ${quoted(`${job.root}/yedek.log`)} 2>&1 ${MARK}`,
    );
  }
  return others.length > 0 ? `${others.join('\n')}\n` : '';
}
