import { useEffect, useRef } from 'react';
import {
  motion as Motion, useMotionValue, useTransform, animate, useInView, useReducedMotion,
} from 'framer-motion';

const toNumber = (value) => (typeof value === 'number'
  ? value
  : parseFloat(String(value).replace(/[^0-9.-]/g, '')));

// Counts up to a figure as it scrolls into view. The real figure is in the DOM
// from the first render, so anything that reads the page before the count
// starts (a screen reader's virtual cursor, find-in-page) gets the number, not
// "0"; and under reduced motion the figure never counts at all.
export default function AnimatedCounter({ value, prefix = '', suffix = '', duration = 1.5, className = '' }) {
  const ref = useRef(null);
  const isInView = useInView(ref, { once: true });
  const reduceMotion = useReducedMotion();
  const target = toNumber(value);
  const motionValue = useMotionValue(target);
  const display = useTransform(motionValue, (latest) => {
    const num = Math.round(latest);
    return prefix + num.toLocaleString() + suffix;
  });

  // The count starts from zero once, when the figure first comes into view;
  // later changes of value animate from the figure already shown.
  const started = useRef(false);
  useEffect(() => {
    if (reduceMotion || !isInView) {
      motionValue.set(target);
      return undefined;
    }
    if (!started.current) {
      started.current = true;
      motionValue.jump(0);
    }
    const controls = animate(motionValue, target, { duration, ease: 'easeOut' });
    return () => controls.stop();
  }, [isInView, reduceMotion, target, motionValue, duration]);

  return <Motion.span ref={ref} className={className}>{display}</Motion.span>;
}
