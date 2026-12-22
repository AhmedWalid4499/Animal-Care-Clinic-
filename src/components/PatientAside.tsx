// What to know about the patient while filling in a visit: who it is, last weight, last visit, vaccinations due.
import { useApp, useQuery } from '../lib/app';
import { getPet, lastWeight, petVaccinations, petVisits } from '../db/repo';
import { addDays, ageParts, today } from '../lib/dates';
import { Facts, Meta, OwnerCode, PetAlerts, PetAvatar } from './ui';

/** Latest vaccination of each type, soonest due first. */
export function useLatestVaccinations(petId: string) {
  return useQuery(() => {
    const seen = new Set<string>();
    return petVaccinations(petId)
      .filter((v) => (seen.has(v.vaccine_type_id) ? false : (seen.add(v.vaccine_type_id), true)))
      .filter((v) => v.next_due_at)
      .sort((a, b) => a.next_due_at!.localeCompare(b.next_due_at!));
  }, [petId]);
}

export function PatientAside({ petId, visitId }: { petId: string; visitId?: string }) {
  const { t, fmt } = useApp();
  const pet = useQuery(() => getPet(petId), [petId]);
  const weight = useQuery(() => lastWeight(petId), [petId]);
  const last = useQuery(() => petVisits(petId).find((v) => v.id !== visitId && v.stage === 'DONE'), [petId, visitId]);
  const due = useLatestVaccinations(petId).filter((v) => v.next_due_at! <= addDays(today(), 7));
  if (!pet) return null;
  const age = pet.date_of_birth ? ageParts(pet.date_of_birth) : null;
  return (
    <aside className="patient">
      <section className="section">
        <div className="who-is">
          <PetAvatar photo={pet.photo_url} species={pet.species} />
          <div className="main-col">
            <b><bdi>{pet.name}</bdi></b>
            <div className="sub"><Meta items={[t(`species.${pet.species}`), pet.breed]} /></div>
            <div className="sub"><bdi>{pet.owner_name}</bdi> <OwnerCode code={pet.owner_code} plain /></div>
          </div>
        </div>
        <PetAlerts flags={pet.alert_flags} note={pet.alert_note} />
        {pet.notes && <p className="note warn">{pet.notes}</p>}
        <Facts className="one" items={[
          [t('pets.sex'), <Meta items={[t(`sex.${pet.sex}`), !!pet.is_neutered && t('pets.neutered')]} />],
          !!age && [t('pets.age'), t('pets.ageValue', { y: age.years, m: age.months })],
          !!weight && [t('pets.lastWeight'), <Meta items={[`${fmt.num(weight.weight_kg, 2)} ${t('common.kg')}`, fmt.date(weight.visited_at)]} />],
          [t('petRecord.lastVisit'), last ? <>{fmt.date(last.visited_at)}<br /><bdi>{last.diagnosis || last.complaint || t(`visitType.${last.type}`)}</bdi></> : t('petRecord.firstVisit')],
          due.length > 0 && [t('petRecord.dueNow'), <>{due.map((v) => <div key={v.id} className={v.next_due_at! < today() ? 'bad-text' : ''}><Meta items={[v.vaccine, fmt.date(v.next_due_at)]} /></div>)}</>],
        ]} />
      </section>
    </aside>
  );
}
