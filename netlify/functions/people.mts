import { handle } from '../../server/lib/handler';
import { people } from '../../server/people';

export default handle((store, caller, input) => people(store, caller, input as never));
