"use client";

import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DatePicker } from '@/components/ui/date-picker';
import { historicalCheckoutError } from '@/lib/einsatz/visitWorkflow';

export default function HistoricalCheckoutDialog({ open, assignment, startedAt, onCancel, onConfirm }: {
  open: boolean; assignment: any; startedAt?: string; onCancel: () => void; onConfirm: (end: string) => void;
}) {
  const [day, setDay] = useState('');
  const [time, setTime] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (open) { setDay(String(assignment?.start_ts || '').slice(0, 10)); setTime(''); setError(''); }
  }, [open, assignment?.id]);
  const confirm = () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      setError('Bitte gib das tatsächliche Enddatum und die Uhrzeit im Format HH:MM an.'); return;
    }
    const end = `${day}T${time}:00.000Z`;
    if (historicalCheckoutError(assignment, { actual_start_time: startedAt }, end, true)) {
      setError('Die Endzeit muss nach dem Einsatzbeginn liegen und darf nicht in der Zukunft sein.'); return;
    }
    onConfirm(end);
  };
  return <Dialog open={open} onOpenChange={value => { if (!value) onCancel(); }}>
    <DialogContent className="max-w-md rounded-xl">
      <DialogHeader><DialogTitle>Offenen Einsatz abschließen</DialogTitle>
        <DialogDescription>Trage ein, wann du diesen Einsatz tatsächlich beendet hast. Anschließend kannst du fehlende Fotos ergänzen.</DialogDescription>
      </DialogHeader>
      <p className="text-sm font-medium">{assignment?.location_text || assignment?.title}</p>
      <div className="space-y-2" role="group" aria-labelledby="checkout-date-label"><p id="checkout-date-label" className="text-sm font-medium">Tatsächliches Enddatum</p>
        <DatePicker value={day} onChange={setDay} />
      </div>
      <div className="space-y-2"><label htmlFor="checkout-time" className="text-sm font-medium">Tatsächliche Endzeit</label>
        <Input id="checkout-time" value={time} onChange={event => {
          const digits = event.target.value.replace(/\D/g, '').slice(0, 4);
          setTime(digits.length > 2 ? `${digits.slice(0, 2)}:${digits.slice(2)}` : digits);
        }} placeholder="HH:MM" inputMode="numeric" maxLength={5} />
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={onCancel}>Abbrechen</Button>
        <Button type="button" onClick={confirm}>Endzeit bestätigen</Button></div>
    </DialogContent>
  </Dialog>;
}
