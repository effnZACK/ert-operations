import {Fault} from './domain.mjs'

const resources = [
  {
    "category": "Training Materials",
    "title": "Class Materials",
    "format": "Folder",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials"
  },
  {
    "category": "Training Materials",
    "title": "Instructor Guide",
    "format": "PDF",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Instructor%20Guide.pdf"
  },
  {
    "category": "Training Materials",
    "title": "Training Plan and Objectives",
    "format": "PDF",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Training%20Plan%20and%20Objectives.pdf"
  },
  {
    "category": "Training Materials",
    "title": "AHA",
    "format": "Folder",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/AHA"
  },
  {
    "category": "Training Materials",
    "title": "Confined Space",
    "format": "Folder",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Confined%20Space"
  },
  {
    "category": "Training Materials",
    "title": "Drills",
    "format": "Folder",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Drills"
  },
  {
    "category": "Training Materials",
    "title": "Equipment",
    "format": "Folder",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Equipment"
  },
  {
    "category": "Training Materials",
    "title": "Medical",
    "format": "Folder",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Medical"
  },
  {
    "category": "Training Documents",
    "title": "Blank Training Log",
    "format": "Excel",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/_layouts/15/Doc.aspx?sourcedoc=%7BC45B7393-DDD6-4D2F-844D-A295ED491D3F%7D&file=BLANK%20Training%20Log.xlsx&action=default&mobileredirect=true"
  },
  {
    "category": "Training Documents",
    "title": "GRN Class Offering",
    "format": "PDF",
    "fleet": "GRN",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Instructor%20Documents/Class%20Offering%20GRN.pdf"
  },
  {
    "category": "Training Documents",
    "title": "Class Times",
    "format": "PDF",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Instructor%20Documents/Class%20Times.pdf"
  },
  {
    "category": "Training Materials",
    "section": "AHA",
    "title": "CPR Checklist",
    "format": "PDF",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/AHA/CPR%20Checklist.pdf"
  },
  {
    "category": "Training Materials",
    "section": "AHA",
    "title": "First Aid Checklist",
    "format": "PDF",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/AHA/First%20Aid%20Checklist.pdf"
  },
  {
    "category": "Training Materials",
    "section": "AHA",
    "title": "Medical Incident",
    "format": "PDF",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/AHA/Medical%20Incident.pdf"
  },
  {
    "category": "Training Materials",
    "section": "Confined Space",
    "title": "BW Bump Test",
    "format": "PDF",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Confined%20Space/BW%20Bump%20Test.pdf"
  },
  {
    "category": "Training Materials",
    "section": "Confined Space",
    "title": "BW Calibration",
    "format": "PDF",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Confined%20Space/BW%20Calibration.pdf"
  },
  {
    "category": "Training Materials",
    "section": "Confined Space",
    "title": "Confined Space",
    "format": "Video",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Confined%20Space/Confined%20Space.mkv"
  },
  {
    "category": "Training Materials",
    "section": "Drills",
    "title": "Confined Space Incident Command",
    "format": "Folder",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Drills/Confined%20Space%20Incident%20Command"
  },
  {
    "category": "Training Materials",
    "section": "Drills",
    "title": "Fire Incident Command",
    "format": "Folder",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Drills/Fire%20Incident%20Command"
  },
  {
    "category": "Training Materials",
    "section": "Drills",
    "title": "Confined Space Drill Checklist",
    "format": "PDF",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Drills/Confined%20Space%20Drill%20Checklist.pdf"
  },
  {
    "category": "Training Materials",
    "section": "Drills",
    "title": "Fire Drill Checklist",
    "format": "PDF",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Drills/Fire%20Drill%20Checklist.pdf"
  },
  {
    "category": "Training Materials",
    "section": "Equipment",
    "title": "Cargo Hold Videos",
    "format": "Folder",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Equipment/Cargo%20Hold%20Videos"
  },
  {
    "category": "Training Materials",
    "section": "Equipment",
    "title": "Fire Equipment Videos",
    "format": "Folder",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Equipment/Fire%20Equipment%20Videos"
  },
  {
    "category": "Training Materials",
    "section": "Equipment",
    "title": "Fall Harness Checklist",
    "format": "PDF",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Equipment/Fall%20Harness%20Checklist.pdf"
  },
  {
    "category": "Training Materials",
    "section": "Equipment",
    "title": "SCBA Checklist",
    "format": "PDF",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Equipment/SCBA%20Checklist.pdf"
  },
  {
    "category": "Training Materials",
    "section": "Equipment",
    "title": "SRL Checklist",
    "format": "PDF",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Equipment/SRL%20Checklist.pdf"
  },
  {
    "category": "Training Materials",
    "section": "Medical",
    "title": "fracturetrainer",
    "format": "Image",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Medical/fracturetrainer.jpg"
  },
  {
    "category": "Training Materials",
    "section": "Medical",
    "title": "Open Fracture Checklist",
    "format": "PDF",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Medical/Open%20Fracture%20Checklist.pdf"
  },
  {
    "category": "Training Materials",
    "section": "Medical",
    "title": "packingtrainer",
    "format": "Image",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Medical/packingtrainer.jpg"
  },
  {
    "category": "Training Materials",
    "section": "Medical",
    "title": "Patient Spinal Immobilization Checklist",
    "format": "PDF",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Medical/Patient%20Spinal%20Immobilization%20Checklist.pdf"
  },
  {
    "category": "Training Materials",
    "section": "Medical",
    "title": "Spinal Immobilization",
    "format": "Video",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Medical/Spinal%20Immobilization.mp4"
  },
  {
    "category": "Training Materials",
    "section": "Medical",
    "title": "Wound Packing Checklist",
    "format": "PDF",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Medical/Wound%20Packing%20Checklist.pdf"
  },
  {
    "category": "Training Materials",
    "section": "Drills / Confined Space Incident Command",
    "title": "Confined Space-Hazardous Atmosphere Checklist",
    "format": "PDF",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Drills/Confined%20Space%20Incident%20Command/Confined%20Space-Hazardous%20Atmosphere%20Checklist.pdf"
  },
  {
    "category": "Training Materials",
    "section": "Drills / Confined Space Incident Command",
    "title": "Confined Space-Safe Atmosphere Checklist",
    "format": "PDF",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Drills/Confined%20Space%20Incident%20Command/Confined%20Space-Safe%20Atmosphere%20Checklist.pdf"
  },
  {
    "category": "Training Materials",
    "section": "Drills / Fire Incident Command",
    "title": "Fire-Engineering Officer",
    "format": "PDF",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Drills/Fire%20Incident%20Command/Fire-Engineering%20Officer.pdf"
  },
  {
    "category": "Training Materials",
    "section": "Drills / Fire Incident Command",
    "title": "Fire-Incident Commander",
    "format": "PDF",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Drills/Fire%20Incident%20Command/Fire-Incident%20Commander.pdf"
  },
  {
    "category": "Training Materials",
    "section": "Drills / Fire Incident Command",
    "title": "Fire-Ops Officer",
    "format": "PDF",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Drills/Fire%20Incident%20Command/Fire-Ops%20Officer.pdf"
  },
  {
    "category": "Training Materials",
    "section": "Drills / Fire Incident Command",
    "title": "Fire-Safety Officer",
    "format": "PDF",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Drills/Fire%20Incident%20Command/Fire-Safety%20Officer.pdf"
  },
  {
    "category": "Training Materials",
    "section": "Equipment / Cargo Hold Videos",
    "title": "Cable Grab",
    "format": "Video",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Equipment/Cargo%20Hold%20Videos/Cable%20Grab.mp4"
  },
  {
    "category": "Training Materials",
    "section": "Equipment / Cargo Hold Videos",
    "title": "Rescue Ladder",
    "format": "Video",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Equipment/Cargo%20Hold%20Videos/Rescue%20Ladder.mp4"
  },
  {
    "category": "Training Materials",
    "section": "Equipment / Fire Equipment Videos",
    "title": "Elide Fire Ball",
    "format": "Video",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Equipment/Fire%20Equipment%20Videos/Elide%20Fire%20Ball.mp4"
  },
  {
    "category": "Training Materials",
    "section": "Equipment / Fire Equipment Videos",
    "title": "FST Pin Usage",
    "format": "Video",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Equipment/Fire%20Equipment%20Videos/FST%20Pin%20Usage.mp4"
  },
  {
    "category": "Training Materials",
    "section": "Equipment / Fire Equipment Videos",
    "title": "How to Use a Fire Extinguisher",
    "format": "Video",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Equipment/Fire%20Equipment%20Videos/How%20to%20Use%20a%20Fire%20Extinguisher.mp4"
  },
  {
    "category": "Training Materials",
    "section": "Equipment / Fire Equipment Videos",
    "title": "The FST by FireTKO",
    "format": "Video",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials/Equipment/Fire%20Equipment%20Videos/The%20FST%20by%20FireTKO.mp4"
  }
]

export function instructorResources(actor,practice) {
  if (actor.role !== 'instructor' || !actor.scopes?.length) {
    throw new Fault(403,'Instructor resource access required')
  }
  const fleets = new Set(actor.scopes.map(scope=>(scope.fleetId ?? '').trim().toUpperCase()))
  if (practice && fleets.has('DEMO-NORTH')) fleets.add('GRN')
  return {sample:practice,resources:resources
    .filter(entry=>!entry.fleet || fleets.has(entry.fleet))
    .map(({category,section,title,format,url})=>({category,section,title,format,url:practice ? undefined : url}))}
}
