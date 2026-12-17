import { useEffect, useState } from 'react';
import { demoRepository } from '../services';

/**
 * Reactive subscription hook to the encapsulated service repository.
 * Components consume typed service methods rather than accessing localStorage directly.
 */
export function useRepositoryVersion(): number {
  const [version, setVersion] = useState(0);

  useEffect(() => {
    return demoRepository.subscribe(() => {
      setVersion((v) => v + 1);
    });
  }, []);

  return version;
}
