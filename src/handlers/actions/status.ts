import * as repo from '../../db/repo';
import { safely } from './shared';

export const driftStatus = () => safely('status', () => repo.stats());
