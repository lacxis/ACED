import { handle } from '../../server/lib/handler';
import { day } from '../../server/day';

export default handle((store, caller, input) => day(store, caller, input as never));
