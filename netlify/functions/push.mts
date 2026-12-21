import { handle } from '../../server/lib/handler';
import { push, type PushInput } from '../../server/push';

export default handle((store, caller, input: PushInput) => push(store, caller, input));
