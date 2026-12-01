import { memoryZoom } from './memory-zoom.ts';
import { describeZoomContract, zoomWorld } from './zoom-contract.ts';

describeZoomContract('the memory adapter', async () => memoryZoom(zoomWorld));
