import { handle } from '../../server/lib/handler';
import { watch, type WatchInput } from '../../server/watch';

export default handle((store, caller, input: WatchInput) => watch(store, caller, input));
