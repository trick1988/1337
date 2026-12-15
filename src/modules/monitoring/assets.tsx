// Monitoringplan: Angaben zu einem Fahrzeug oder einer Maschine im Plan (0035_plan_objekte.sql)
import { Link } from 'react-router-dom';
import type { Machine, PlanItem, Vehicle } from '../../lib/data';
import { intCH } from '../../lib/format';
import { DuePill } from '../flotte/common';

/** Name wie in der Datenbank (vehicle_label / machine_label): Kennzeichen und Marke bzw. Name der Maschine */
export const vehicleName = (v: Pick<Vehicle, 'plate' | 'make' | 'model'>) => {
  const mm = [v.make, v.model].map((x) => (x ?? '').trim()).filter(Boolean).join(' ');
  return (v.plate + (mm ? ` · ${mm}` : '')).trim().slice(0, 120);
};
export const machineName = (m: Pick<Machine, 'name'>) => m.name.trim().slice(0, 120);

export function AssetInfo({ item, vehicle, machine, person }: { item: PlanItem; vehicle?: Vehicle; machine?: Machine; person: (id: string | null | undefined) => string | null }) {
  const isVeh = item.article === '_fz';
  const gone = isVeh ? !item.vehicle_id : !item.machine_id;
  if (gone) return <p className="note small" id="asset-gone">{isVeh ? 'Dieses Fahrzeug ist nicht mehr in der Fahrzeugverwaltung.' : 'Diese Maschine ist nicht mehr in der Maschinenverwaltung.'} Der Punkt bleibt mit Bemerkung und Fotos im Plan, bis Sie ihn entfernen.</p>;
  if (isVeh && vehicle) {
    const mm = [vehicle.make, vehicle.model].filter(Boolean).join(' ');
    return (
      <div className="assetinfo" id="asset-info">
        <dl>
          <dt>Fahrzeug</dt><dd>{vehicle.plate}{mm ? ` · ${mm}` : ''}</dd>
          <dt>Fahrer/in</dt><dd>{person(vehicle.driver_id) ?? '–'}</dd>
          {vehicle.km != null && <><dt>Kilometerstand</dt><dd>{intCH(vehicle.km)} km</dd></>}
        </dl>
        <div className="row wrap"><DuePill label="MFK" date={vehicle.mfk_date} /><DuePill label="Service" date={vehicle.service_date} /></div>
        <Link className="btn sm" to={`/m/fahrzeuge/${vehicle.id}`}>In der Fahrzeugverwaltung öffnen</Link>
      </div>
    );
  }
  if (!isVeh && machine) {
    return (
      <div className="assetinfo" id="asset-info">
        <dl>
          <dt>Maschine</dt><dd>{machine.name}{machine.kind ? ` · ${machine.kind}` : ''}</dd>
          {machine.serial && <><dt>Seriennummer</dt><dd>{machine.serial}</dd></>}
          {machine.location && <><dt>Standort</dt><dd>{machine.location}</dd></>}
          <dt>Zuständig</dt><dd>{person(machine.assignee_id) ?? '–'}</dd>
          {machine.interval_months ? <><dt>Wartung</dt><dd>alle {machine.interval_months} Monate</dd></> : null}
        </dl>
        <div className="row wrap"><DuePill label="Wartung" date={machine.service_date} /></div>
        <Link className="btn sm" to={`/m/maschinen/${machine.id}`}>In der Maschinenverwaltung öffnen</Link>
      </div>
    );
  }
  return <p className="muted small">{isVeh ? 'Fahrzeug aus der Fahrzeugverwaltung.' : 'Maschine aus der Maschinenverwaltung.'}</p>;
}
