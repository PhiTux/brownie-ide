/** Whether one works here with a finger, as on a tablet. There is no right click then. */
export const touch = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
