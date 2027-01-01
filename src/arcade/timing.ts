import { DT, TICK_HZ } from '../sim/constants';
import { stepFlight, type Flight, type FlightEvent, type FlightInput } from '../sim/flight';

export const NOVA_PULL = .18;
export const WAVE_SPEED = 51;

// Le rythme est décidé au tick de contact. Une image qui couvre plusieurs
// ticks ne doit pas laisser passer un deuxième impact pendant l'arrêt.
export class FlightClock {
  private balance = 0;
  private slowTicks = 0;
  private lesson = 0;

  advance(s: Flight, input: FlightInput, elapsed: number, teaching: boolean): void {
    this.balance += elapsed;
    while (!s.ended) {
      const cost = this.slowTicks || this.lesson ? DT / .42 : DT;
      if (this.balance + 1e-10 < cost) break;
      this.balance -= cost;
      if (this.slowTicks) this.slowTicks--;
      if (this.lesson) this.lesson--;
      const start = s.events.length;
      stepFlight(s, input);
      input.nova = false;
      let stop = 0;
      for (let i = start; i < s.events.length; i++) {
        stop = Math.max(stop, this.impact(s.events[i], teaching));
      }
      this.balance -= stop;
    }
  }

  private impact(e: FlightEvent, teaching: boolean): number {
    if (e.type === 'ready' && teaching) this.lesson = Math.round(2.5 * .42 * TICK_HZ);
    if (e.type === 'nova') {
      this.lesson = 0;
      if (e.core && e.core !== 'nova') {
        this.slowTicks = Math.max(8, this.slowTicks);
        return .065;
      }
      this.slowTicks = 17;
      return NOVA_PULL;
    }
    if (e.type === 'kill' && e.variant) {
      this.slowTicks = Math.max(12, this.slowTicks);
      return .075;
    }
    if (e.type === 'bomb' && e.damage) {
      this.slowTicks = Math.max(10, this.slowTicks);
      return Math.min(.055, .018 + .0015 * Math.abs(e.vy));
    }
    if (e.type === 'catch' && e.late) this.slowTicks = Math.max(8, this.slowTicks);
    return 0;
  }
}
