// Must fail lint: another Tapeplot package is imported by its name, never by a path into its source.
import { formatPrice } from '../../core/src/priceFormat';

export const format = formatPrice;
