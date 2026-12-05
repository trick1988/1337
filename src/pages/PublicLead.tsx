import { useEffect, useRef } from 'react';
import { mountLeadForm } from '../anfrage/widget';
import { backend } from '../lib/backend';

/** Öffentliches Anfrageformular trick2.com/anfrage/<firma>: ohne Login, für Kundinnen und Kunden der Firma */
export default function PublicLead({ slug }: { slug: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    document.title = 'Anfrage senden';
    if (!ref.current) return;
    return mountLeadForm(ref.current, { slug, embedded: false, api: backend.publicLeadApi() });
  }, [slug]);
  return (
    <main className="pubform">
      <div ref={ref} className="pubin" />
    </main>
  );
}
