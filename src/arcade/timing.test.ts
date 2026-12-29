import { describe, expect, it } from 'vitest';
import { createFlight, drainFlightEvents, type FlightEvent } from '../sim/flight';
import { DT } from '../sim/constants';
import { FlightClock, NOVA_PULL } from './timing';

describe('Rythme du vol', () => {
  it('préserve les entrées pendant la contraction et ne dépense la NOVA qu’une fois', () => {
    const s = createFlight(20, 92), clock = new FlightClock();
    s.charge = 100;
    const input = { nova: true, dx: 1 };
    clock.advance(s, input, DT, false);
    const position = s.ship.x;
    expect(input.nova).toBe(false);
    input.dx = -1;
    clock.advance(s, input, NOVA_PULL, false);
    expect(s.tick).toBe(1);
    expect(s.ship.x).toBe(position);
    clock.advance(s, input, .08, false);
    expect(s.ship.x).toBeLessThan(position);
    expect(s.events.filter(e => e.type === 'nova')).toHaveLength(1);
  });

  it('produit les mêmes résultats à 30, 60 et 144 Hz, même pendant les arrêts et ralentis', () => {
    function run(hz: number) {
      const s = createFlight(22, 15), clock = new FlightClock();
      const events: FlightEvent[] = [];
      s.charge = 100;
      const input = { nova: true, dx: 1 };
      for (let i = 0; i < 7 * hz; i++) {
        if (i === hz * 2) input.dx = -1;
        clock.advance(s, input, 1 / hz, false);
        events.push(...drainFlightEvents(s));
      }
      return { s, events };
    }
    const baseline = run(60);
    expect(baseline.s.tick).toBeLessThan(7 / DT);
    expect(run(30)).toEqual(baseline);
    expect(run(144)).toEqual(baseline);
  });
});
