export function getSpeed({ throttle, brake }) {
  return throttle - brake;
}
