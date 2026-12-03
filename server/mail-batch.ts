// Leave headroom in the 120 s Function for the final Graph request and DB confirmation.
const admissionMs = 60_000;

export function createMailBatch(
  canDeliver: () => Promise<boolean>,
  isThrottled: () => boolean,
  deliver: () => Promise<boolean>,
  now = () => performance.now(),
) {
  let active = false;
  return async (limit: 1 | 3) => {
    if (active) return { state: 'busy', processed: 0 };
    active = true;
    const until = now() + admissionMs;
    let processed = 0;
    try {
      if (!(await canDeliver())) return { state: 'not_ready', processed };
      while (processed < limit && now() < until) {
        if (isThrottled()) return { state: 'throttled', processed };
        if (!(await deliver())) break;
        processed++;
      }
      return { state: 'finished', processed };
    } finally {
      active = false;
    }
  };
}
