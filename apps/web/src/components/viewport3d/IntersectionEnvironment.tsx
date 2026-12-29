"use client";

import { useMemo } from "react";
import type { RoadArm, StaticProp, StaticSceneGeometry } from "@replay4d/contracts";

interface IntersectionEnvironmentProps {
  staticScene: StaticSceneGeometry;
  showGrid: boolean;
}

function RoadArmMesh({ arm }: { arm: RoadArm }) {
  const halfCore = arm.width_m / 2;
  const armLen = arm.length_m;
  const rotY = (arm.direction_deg * Math.PI) / 180;
  const centerOffset = halfCore + armLen / 2;
  const sidewalkWidth = 2.6;
  const curbWidth = 0.25;
  const laneCount = Math.max(1, arm.lanes_inbound + arm.lanes_outbound);
  const laneWidth = arm.width_m / laneCount;

  const zebraStripes = useMemo(() => {
    const count = 8;
    const margin = 0.7;
    const usable = arm.width_m - margin * 2;
    const step = usable / count;
    return Array.from({ length: count }, (_, i) => -usable / 2 + step * (i + 0.5));
  }, [arm.width_m]);

  const dashPositions = useMemo(() => {
    const start = halfCore + 4.8;
    const end = halfCore + armLen - 1.5;
    const items: number[] = [];
    for (let z = start; z < end; z += 4.2) {
      items.push(z);
    }
    return items;
  }, [halfCore, armLen]);

  return (
    <group rotation={[0, rotY, 0]}>
      {/* Asphalt surface */}
      <mesh
        position={[0, 0.005, centerOffset]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
      >
        <planeGeometry args={[arm.width_m, armLen]} />
        <meshStandardMaterial color="#272B32" roughness={0.92} metalness={0.04} />
      </mesh>

      {/* Curbs and sidewalks */}
      {arm.has_sidewalk && (
        <>
          <mesh position={[-(halfCore + curbWidth / 2), 0.09, centerOffset]} receiveShadow castShadow>
            <boxGeometry args={[curbWidth, 0.18, armLen]} />
            <meshStandardMaterial color="#59616E" roughness={0.85} />
          </mesh>
          <mesh position={[halfCore + curbWidth / 2, 0.09, centerOffset]} receiveShadow castShadow>
            <boxGeometry args={[curbWidth, 0.18, armLen]} />
            <meshStandardMaterial color="#59616E" roughness={0.85} />
          </mesh>
          <mesh
            position={[-(halfCore + curbWidth + sidewalkWidth / 2), 0.075, centerOffset]}
            receiveShadow
          >
            <boxGeometry args={[sidewalkWidth, 0.15, armLen]} />
            <meshStandardMaterial color="#383E48" roughness={0.9} />
          </mesh>
          <mesh
            position={[halfCore + curbWidth + sidewalkWidth / 2, 0.075, centerOffset]}
            receiveShadow
          >
            <boxGeometry args={[sidewalkWidth, 0.15, armLen]} />
            <meshStandardMaterial color="#383E48" roughness={0.9} />
          </mesh>
        </>
      )}

      {/* Double center divider lines */}
      <mesh position={[-0.12, 0.015, halfCore + 3.4 + (armLen - 3.4) / 2]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[0.12, Math.max(0.5, armLen - 3.4)]} />
        <meshStandardMaterial color="#C89B3C" roughness={0.75} />
      </mesh>
      <mesh position={[0.12, 0.015, halfCore + 3.4 + (armLen - 3.4) / 2]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[0.12, Math.max(0.5, armLen - 3.4)]} />
        <meshStandardMaterial color="#C89B3C" roughness={0.75} />
      </mesh>

      {/* Dashed lane dividers */}
      {laneCount >= 4 &&
        [-laneWidth, laneWidth].map((xPos) =>
          dashPositions.map((zPos) => (
            <mesh
              key={`dash-${xPos}-${zPos}`}
              position={[xPos, 0.015, zPos]}
              rotation={[-Math.PI / 2, 0, 0]}
            >
              <planeGeometry args={[0.11, 2.0]} />
              <meshStandardMaterial color="#AEB6C2" roughness={0.7} />
            </mesh>
          ))
        )}

      {/* Stop bar */}
      <mesh position={[-arm.width_m * 0.25, 0.016, halfCore + 3.2]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[arm.width_m * 0.44, 0.42]} />
        <meshStandardMaterial color="#D5DAE2" roughness={0.7} />
      </mesh>

      {/* Zebra crosswalk */}
      {arm.has_crosswalk &&
        zebraStripes.map((xStripe, idx) => (
          <mesh
            key={`zebra-${idx}`}
            position={[xStripe, 0.016, halfCore + 1.45]}
            rotation={[-Math.PI / 2, 0, 0]}
          >
            <planeGeometry args={[0.62, 2.2]} />
            <meshStandardMaterial color="#D8DDE5" roughness={0.72} />
          </mesh>
        ))}

      {/* Subtle outer edge lines */}
      {[-halfCore + 0.22, halfCore - 0.22].map((edgeX) => (
        <mesh key={`edge-${edgeX}`} position={[edgeX, 0.014, centerOffset]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[0.1, armLen]} />
          <meshStandardMaterial color="#737B88" roughness={0.8} />
        </mesh>
      ))}
    </group>
  );
}

function TrafficLightProp({ prop }: { prop: StaticProp }) {
  return (
    <group position={[prop.position.x, prop.position.y, prop.position.z]} rotation={[0, prop.yaw_rad, 0]}>
      {/* Base collar */}
      <mesh position={[0, 0.2, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.24, 0.3, 0.4, 8]} />
        <meshStandardMaterial color="#4D5460" roughness={0.6} metalness={0.45} />
      </mesh>
      {/* Vertical mast */}
      <mesh position={[0, 3.1, 0]} castShadow>
        <cylinderGeometry args={[0.1, 0.14, 5.8, 8]} />
        <meshStandardMaterial color="#606978" roughness={0.45} metalness={0.65} />
      </mesh>
      {/* Cantilever arm */}
      <mesh position={[0, 5.55, 2.0]} rotation={[Math.PI / 2, 0, 0]} castShadow>
        <cylinderGeometry args={[0.075, 0.095, 4.1, 8]} />
        <meshStandardMaterial color="#606978" roughness={0.45} metalness={0.65} />
      </mesh>
      {/* Overhead signal housing */}
      <group position={[0, 5.1, 3.25]}>
        <mesh castShadow>
          <boxGeometry args={[0.42, 1.08, 0.34]} />
          <meshStandardMaterial color="#202328" roughness={0.6} metalness={0.3} />
        </mesh>
        <mesh position={[0, 0.3, 0.18]}>
          <circleGeometry args={[0.11, 12]} />
          <meshStandardMaterial color="#E05252" emissive="#E05252" emissiveIntensity={0.65} />
        </mesh>
        <mesh position={[0, 0, 0.18]}>
          <circleGeometry args={[0.11, 12]} />
          <meshStandardMaterial color="#E59B2C" emissive="#7C4D0E" emissiveIntensity={0.25} />
        </mesh>
        <mesh position={[0, -0.3, 0.18]}>
          <circleGeometry args={[0.11, 12]} />
          <meshStandardMaterial color="#3BB273" emissive="#3BB273" emissiveIntensity={0.55} />
        </mesh>
      </group>
      {/* Secondary pole housing */}
      <group position={[0, 3.25, 0.25]}>
        <mesh castShadow>
          <boxGeometry args={[0.32, 0.78, 0.24]} />
          <meshStandardMaterial color="#202328" roughness={0.6} />
        </mesh>
        <mesh position={[0, 0.2, 0.13]}>
          <circleGeometry args={[0.075, 10]} />
          <meshStandardMaterial color="#E05252" emissive="#E05252" emissiveIntensity={0.45} />
        </mesh>
        <mesh position={[0, -0.2, 0.13]}>
          <circleGeometry args={[0.075, 10]} />
          <meshStandardMaterial color="#3BB273" emissive="#3BB273" emissiveIntensity={0.45} />
        </mesh>
      </group>
    </group>
  );
}

function StopSignProp({ prop }: { prop: StaticProp }) {
  return (
    <group position={[prop.position.x, prop.position.y, prop.position.z]} rotation={[0, prop.yaw_rad, 0]}>
      <mesh position={[0, 1.35, 0]} castShadow>
        <cylinderGeometry args={[0.045, 0.055, 2.7, 6]} />
        <meshStandardMaterial color="#7B8494" roughness={0.45} metalness={0.7} />
      </mesh>
      <mesh position={[0, 2.5, 0.05]} rotation={[0, 0, Math.PI / 8]} castShadow>
        <cylinderGeometry args={[0.42, 0.42, 0.05, 8]} />
        <meshStandardMaterial color="#ECEEF2" roughness={0.5} />
      </mesh>
      <mesh position={[0, 2.5, 0.06]} rotation={[Math.PI / 2, Math.PI / 8, 0]}>
        <cylinderGeometry args={[0.37, 0.37, 0.06, 8]} />
        <meshStandardMaterial color="#B83232" roughness={0.55} />
      </mesh>
    </group>
  );
}

function StreetLampProp({ prop }: { prop: StaticProp }) {
  return (
    <group position={[prop.position.x, prop.position.y, prop.position.z]} rotation={[0, prop.yaw_rad, 0]}>
      <mesh position={[0, 3.2, 0]} castShadow>
        <cylinderGeometry args={[0.07, 0.12, 6.4, 8]} />
        <meshStandardMaterial color="#586170" roughness={0.45} metalness={0.65} />
      </mesh>
      <mesh position={[0, 6.3, 0.75]} rotation={[Math.PI / 2, 0, 0]} castShadow>
        <cylinderGeometry args={[0.05, 0.06, 1.6, 6]} />
        <meshStandardMaterial color="#586170" roughness={0.45} metalness={0.65} />
      </mesh>
      <mesh position={[0, 6.18, 1.45]}>
        <boxGeometry args={[0.34, 0.12, 0.56]} />
        <meshStandardMaterial color="#2A2F37" roughness={0.6} />
      </mesh>
      <mesh position={[0, 6.11, 1.45]}>
        <boxGeometry args={[0.26, 0.03, 0.44]} />
        <meshStandardMaterial color="#F5DCA8" emissive="#F5C97B" emissiveIntensity={0.65} />
      </mesh>
    </group>
  );
}

function BuildingBlockProp({ prop }: { prop: StaticProp }) {
  const { x: w, y: h, z: d } = prop.scale;
  const toneIndex = Math.abs(prop.prop_id.charCodeAt(prop.prop_id.length - 1)) % 3;
  const facadeColor = ["#3B414C", "#424854", "#353B45"][toneIndex];
  const windowFloors = Math.max(2, Math.floor(h / 3.2));

  return (
    <group position={[prop.position.x, prop.position.y, prop.position.z]} rotation={[0, prop.yaw_rad, 0]}>
      {/* Main architectural mass */}
      <mesh position={[0, h / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[w, h, d]} />
        <meshStandardMaterial color={facadeColor} roughness={0.86} metalness={0.08} />
      </mesh>
      {/* Roof parapet cap */}
      <mesh position={[0, h + 0.22, 0]} castShadow receiveShadow>
        <boxGeometry args={[w + 0.35, 0.44, d + 0.35]} />
        <meshStandardMaterial color="#2A2F37" roughness={0.82} />
      </mesh>
      {/* Subtle rooftop HVAC mechanical box */}
      <mesh position={[w * 0.18, h + 0.85, -d * 0.15]} castShadow>
        <boxGeometry args={[w * 0.26, 0.85, d * 0.22]} />
        <meshStandardMaterial color="#4A515E" roughness={0.78} />
      </mesh>
      {/* Architectural window ribbon bands */}
      {Array.from({ length: windowFloors }, (_, i) => {
        const y = 2.0 + i * 2.9;
        if (y > h - 1.2) return null;
        return (
          <mesh key={`win-${i}`} position={[0, y, 0]}>
            <boxGeometry args={[w + 0.06, 0.85, d + 0.06]} />
            <meshStandardMaterial
              color="#223041"
              roughness={0.28}
              metalness={0.45}
            />
          </mesh>
        );
      })}
    </group>
  );
}

function TreeProp({ prop }: { prop: StaticProp }) {
  const s = prop.scale.y || 1;
  return (
    <group position={[prop.position.x, prop.position.y, prop.position.z]} rotation={[0, prop.yaw_rad, 0]} scale={[s, s, s]}>
      {/* Planter ring */}
      <mesh position={[0, 0.12, 0]} receiveShadow>
        <cylinderGeometry args={[0.7, 0.78, 0.24, 8]} />
        <meshStandardMaterial color="#4E5663" roughness={0.9} />
      </mesh>
      {/* Trunk */}
      <mesh position={[0, 1.25, 0]} castShadow>
        <cylinderGeometry args={[0.16, 0.24, 2.3, 6]} />
        <meshStandardMaterial color="#5C4A3A" roughness={0.95} />
      </mesh>
      {/* Low-poly layered foliage */}
      <mesh position={[0, 2.85, 0]} castShadow receiveShadow>
        <dodecahedronGeometry args={[1.25, 0]} />
        <meshStandardMaterial color="#3F5E48" roughness={0.92} flatShading />
      </mesh>
      <mesh position={[0.45, 3.65, 0.2]} castShadow>
        <dodecahedronGeometry args={[0.82, 0]} />
        <meshStandardMaterial color="#4E7358" roughness={0.9} flatShading />
      </mesh>
      <mesh position={[-0.4, 3.4, -0.35]} castShadow>
        <dodecahedronGeometry args={[0.75, 0]} />
        <meshStandardMaterial color="#35523E" roughness={0.92} flatShading />
      </mesh>
    </group>
  );
}

export function IntersectionEnvironment({ staticScene, showGrid }: IntersectionEnvironmentProps) {
  const coreWidth = useMemo(() => {
    const ew = staticScene.road_arms.find((a) => a.direction_deg === 90 || a.direction_deg === 270);
    return ew?.width_m ?? 12;
  }, [staticScene.road_arms]);

  const coreDepth = useMemo(() => {
    const ns = staticScene.road_arms.find((a) => a.direction_deg === 0 || a.direction_deg === 180);
    return ns?.width_m ?? 12;
  }, [staticScene.road_arms]);

  const cornerOffsets: [number, number][] = [
    [-(coreWidth / 2 + 12), -(coreDepth / 2 + 12)],
    [coreWidth / 2 + 12, -(coreDepth / 2 + 12)],
    [coreWidth / 2 + 12, coreDepth / 2 + 12],
    [-(coreWidth / 2 + 12), coreDepth / 2 + 12],
  ];

  return (
    <group>
      {/* Large matte studio ground base */}
      <mesh position={[0, -0.02, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[180, 180]} />
        <meshStandardMaterial color="#191C22" roughness={0.96} metalness={0.02} />
      </mesh>

      {/* Corner sidewalk pads */}
      {cornerOffsets.map(([cx, cz], i) => (
        <mesh key={`corner-${i}`} position={[cx, 0.06, cz]} receiveShadow>
          <boxGeometry args={[24, 0.12, 24]} />
          <meshStandardMaterial color="#2D323A" roughness={0.92} />
        </mesh>
      ))}

      {/* Central intersection asphalt box */}
      <mesh
        position={[staticScene.intersection_center.x, 0.008, staticScene.intersection_center.z]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
      >
        <planeGeometry args={[coreWidth + 0.1, coreDepth + 0.1]} />
        <meshStandardMaterial color="#272B32" roughness={0.92} metalness={0.04} />
      </mesh>

      {/* Subtle metric reference grid */}
      {showGrid && (
        <gridHelper args={[80, 40, "#3A4250", "#252B35"]} position={[0, 0.011, 0]} />
      )}

      {/* Road arms */}
      {staticScene.road_arms.map((arm) => (
        <RoadArmMesh key={arm.arm_id} arm={arm} />
      ))}

      {/* Static infrastructure and environmental props */}
      {staticScene.props.map((prop) => {
        switch (prop.prop_type) {
          case "traffic_light":
            return <TrafficLightProp key={prop.prop_id} prop={prop} />;
          case "stop_sign":
            return <StopSignProp key={prop.prop_id} prop={prop} />;
          case "street_lamp":
            return <StreetLampProp key={prop.prop_id} prop={prop} />;
          case "building_block":
            return <BuildingBlockProp key={prop.prop_id} prop={prop} />;
          case "tree":
            return <TreeProp key={prop.prop_id} prop={prop} />;
          default:
            return (
              <mesh
                key={prop.prop_id}
                position={[prop.position.x, prop.scale.y / 2, prop.position.z]}
                rotation={[0, prop.yaw_rad, 0]}
                castShadow
                receiveShadow
              >
                <boxGeometry args={[prop.scale.x, prop.scale.y, prop.scale.z]} />
                <meshStandardMaterial color="#4B5260" roughness={0.85} />
              </mesh>
            );
        }
      })}
    </group>
  );
}
