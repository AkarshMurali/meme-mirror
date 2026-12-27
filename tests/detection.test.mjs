import test from "node:test";
import assert from "node:assert/strict";
import { REACTIONS, memePath, classifyExpression, classifyHand, chooseHandGesture, createStabilizer } from "../detection.mjs";

const scores = values => Object.entries(values).map(([categoryName, score]) => ({categoryName,score}));

test("facial expressions and absent faces are differentiated", () => {
  const cases = [
    [{mouthSmileLeft:.8},"happy"], [{mouthFrownRight:.6},"sad"],
    [{jawOpen:.8,browInnerUp:.7},"surprised"], [{eyeWideRight:.7},"fearful"],
    [{browDownRight:.6},"angry"], [{noseSneerLeft:.6},"disgusted"],
    [{jawOpen:.01},"neutral"], [{mouthPucker:.7},"neutral"]
  ];
  for (const [values, expected] of cases) assert.equal(classifyExpression(scores(values)), expected);
  assert.equal(classifyExpression(), null);
});
test("missing reaction resolves to an existing-style GIF filename", () => {
  assert.equal(memePath("missing"),"memes/missing.gif");
  assert.equal(memePath("neutral"),"memes/neutral.jpg");
  assert.equal(memePath("peace"),"memes/peace.gif");
  assert.equal(Object.keys(REACTIONS).length,16);
  assert.equal(memePath("unknown"),null);
});
function hand({thumb=false, fingers=[], ok=false} = {}) {
  const points = Array.from({ length:21 },()=>({x:0,y:0}));
  const xy=(i,x,y)=>points[i]={x,y};
  xy(0,0,0); xy(1,-.4,-.3); xy(2,-.55,-.6);
  if (thumb) { xy(3,-.9,-.75); xy(4,-1.25,-.9); }
  else { xy(3,-.45,-.82); xy(4,-.20,-.86); }
  for (const [finger,x,y] of [[0,-.38,-1],[1,0,-1.1],[2,.35,-1],[3,.6,-.85]]) {
    const base=5+4*finger;
    xy(base,x,y);
    xy(base+1,x,y-.35);
    if (fingers.includes(finger)) {
      xy(base+2,x,y-.65); xy(base+3,x,y-.95);
    } else {
      xy(base+2,x+.1,y-.2); xy(base+3,x+.16,y+.07);
    }
  }
  if (ok) xy(4,points[8].x,points[8].y);
  return points;
}
test("pose rules cover all eight gestures on synthetic landmarks", () => {
  const cases = [
    [{thumb:true},"thumbsup"], [{},"fist"], [{fingers:[0,1]},"peace"],
    [{fingers:[0,1,2,3]},"wave"], [{fingers:[0]},"point"],
    [{fingers:[0,3]},"rockon"], [{thumb:true,fingers:[3]},"callme"],
    [{fingers:[1,2,3],ok:true},"ok"]
  ];
  for (const [pose,expected] of cases) {
    const landmarks = hand(pose);
    assert.equal(classifyHand(landmarks),expected);
    assert.equal(classifyHand(landmarks.map(({x,y})=>({x:5-2*y,y:2*x+3}))),expected);
  }
  assert.equal(classifyHand([]),null);
  assert.equal(classifyHand(hand({fingers:[1]})),null);
});
test("when both hands are present, a valid stable gesture wins", () => {
  assert.equal(chooseHandGesture({landmarks:[hand({fingers:[1]}),hand({fingers:[0,1]})]},1,"neutral"),"peace");
  assert.equal(chooseHandGesture({landmarks:[hand(),hand({thumb:true})]},1,"thumbsup"),"thumbsup");
});
test("stabilizer filters brief changes, then applies persistent reactions", () => {
  const stable=createStabilizer("neutral",180,350);
  assert.equal(stable.observe("happy",0),null);
  assert.equal(stable.observe("happy",100),null);
  assert.equal(stable.observe("neutral",150),null);
  assert.equal(stable.current,"neutral");
  assert.equal(stable.observe("happy",200),null);
  assert.equal(stable.observe("happy",381),"happy");
  assert.equal(stable.observe("missing",400),null);
  assert.equal(stable.observe("missing",749),null);
  assert.equal(stable.observe("missing",750),"missing");
  stable.reset("peace");
  assert.equal(stable.current,"peace");
});
