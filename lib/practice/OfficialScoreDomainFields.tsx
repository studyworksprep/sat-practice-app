import { SAT_DOMAIN_BANDS, SAT_DOMAIN_GROUPS, type DomainScores } from './official-tests';
import s from './OfficialScoreDomainFields.module.css';

export function OfficialScoreDomainFields({
  scores,
  disabled,
}: {
  scores?: DomainScores;
  disabled?: boolean;
}) {
  return (
    <div className={s.domains}>
      <p className={s.hint}>Enter the number of filled bars for each domain on the score report.</p>
      {SAT_DOMAIN_GROUPS.map(({ section, fields }) => (
        <fieldset key={section} className={s.group} disabled={disabled}>
          <legend>{section}</legend>
          {fields.map(([key, label]) => (
            <label key={key} className={s.field}>
              <span>{label}</span>
              <select name={key} defaultValue={scores?.[key] ?? ''}>
                <option value="">Blank</option>
                {SAT_DOMAIN_BANDS.map((band) => (
                  <option key={band} value={band}>{band}</option>
                ))}
              </select>
            </label>
          ))}
        </fieldset>
      ))}
    </div>
  );
}
